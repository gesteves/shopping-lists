// applyOps: the one write path. The app (through sync), the MCP tools, and
// the server use it. See "Sync design" in docs/PLAN.md.
//
// Merge rules:
//   - Each field has its own HLC clock (`clocks`). An op writes a field only
//     if its HLC is newer than the clock of that field. Thus concurrent edits
//     to different fields both stay, and an old offline edit loses to a newer
//     edit.
//   - "deleted" is a field too. A delete writes deleted = true. A restore and
//     each edit write deleted = false. Thus the later of a delete and an edit
//     wins, in each order of arrival.
//   - An op that writes only clocks (no visible change) is "applied" with
//     `changed: false`. It gets no seq, no activity row, and no poke.
//   - Each op is applied one time only (processed_ops). A retry gets
//     "duplicate" and the first result.
//   - The store section: a person selects it ("section" clock), or the
//     classifier sets it (setAutoSections, with no clock). A section-only
//     change writes no activity row: it sends no push.
//   - The store sections themselves (addSection, updateSection,
//     deleteSection, restoreSection) are for all lists. They write no
//     activity row. A delete sets each item of the section back to Auto.
import "server-only";
import { and, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "@/db/client";
import {
  activity,
  items,
  lists,
  nameSections,
  processedOps,
  serverSeq,
  storeSections,
  type ActivitySnapshot,
} from "@/db/schema";
import { DAY_MS, EXPIRE_AFTER_DAYS } from "@/shared/expiry";
import { nameKeyOf, sectionKey } from "@/shared/section-key";
import {
  forgetPickedSection,
  forgetSection,
  loadCatalog,
  lookupSection,
  pickedSection,
  savePickedSection,
  type Catalog,
} from "./sections/catalog";
import { cleanHints, labelKey } from "@/shared/sections";
import { HlcError, parse, type HlcClock } from "@/shared/hlc";
import { nameKey } from "@/shared/names";
import { ASK_COOLDOWN_MS } from "@/shared/ops";
import type {
  ItemClocks,
  ListClocks,
  Op,
  OpOf,
  ListOpType,
  SectionClocks,
  Agent,
  Via,
} from "@/shared/ops";
import type { OpResult, RejectReason, StoredResult } from "@/shared/sync";
import { isAdmin } from "./admins";
import { bus } from "./bus";
import { getServerClock } from "./clock";

export type { OpResult, RejectReason, StoredResult };

/**
 * A request to add items that gets to the server this long after its op
 * time waited in an outbox (#224). It goes to the history, with no push: the
 * shopping trip is over.
 */
export const ASK_LATE_MS = 10 * 60_000;

export interface Actor {
  /** The users.id of the person. An MCP write uses the token owner. */
  id: string;
}

export interface ApplyResult {
  results: OpResult[];
  /** The last seq of this call, or null if no row changed. */
  seq: number | null;
}

export interface ApplyOptions {
  db?: Db;
  clock?: HlcClock;
  /** Server time in ms, for `activity.at`. Tests give a fixed value. */
  now?: () => number;
  /** The MCP client kind of an "mcp" call (#222). The default is "ai". */
  agent?: Agent;
}

type ListRow = typeof lists.$inferSelect;
type ItemRow = typeof items.$inferSelect;
type ItemSet = Partial<typeof items.$inferInsert>;
type ListSet = Partial<typeof lists.$inferInsert>;

interface Ctx {
  tx: Tx;
  actor: Actor;
  via: Via;
  /** The MCP client kind (#222): null for "app". */
  agent: Agent | null;
  now: Date;
  lastSeq: number | null;
  /** Items with no section after the op: the classifier sorts them. */
  unsorted: Set<string>;
  /** The live sections, read when an op needs them (catalogOf). */
  catalog: Catalog | null;
  /** True if an op changed the store sections. */
  sectionsChanged: boolean;
  /**
   * The `private_to` of each list that has activity rows in this call
   * (privateOwner). setListPrivate removes the entry of its list.
   */
  owners: Map<string, string | null>;
}

/** The live sections in the transaction. A section op reads them again. */
function catalogOf(ctx: Ctx): Catalog {
  ctx.catalog ??= loadCatalog(ctx.tx);
  return ctx.catalog;
}

/** One activity row of an op. */
interface ActivityRow {
  /** The type of the activity row, if it is not the op type. */
  type?: ListOpType;
  listId: string;
  itemId?: string;
  snapshot: ActivitySnapshot;
}

/**
 * What one op did. `activity` is set only if a row changed. A bulk op gives
 * one activity row for each item that it changed (#133).
 */
interface Outcome {
  result: StoredResult;
  activity?: ActivityRow | ActivityRow[];
}

/**
 * Apply ops for one person, in one transaction. Each op gets a result, in the
 * same order. The ops must be valid (`opSchema`).
 *
 * It throws only on an unexpected error. Then nothing is written.
 */
export function applyOps(
  actor: Actor,
  via: Via,
  ops: readonly Op[],
  options: ApplyOptions = {},
): ApplyResult {
  const db = options.db ?? getDb();
  const clock = options.clock ?? getServerClock();
  const now = options.now ?? Date.now;

  const { results, seq, unsorted, sectionsChanged } = db.transaction((tx) => {
    const ctx: Ctx = {
      tx,
      actor,
      via,
      agent: via === "mcp" ? (options.agent ?? "ai") : null,
      now: new Date(now()),
      lastSeq: null,
      unsorted: new Set(),
      catalog: null,
      sectionsChanged: false,
      owners: new Map(),
    };
    const results = ops.map((op) => applyOne(ctx, clock, op));
    return {
      results,
      seq: ctx.lastSeq,
      unsorted: ctx.unsorted,
      sectionsChanged: ctx.sectionsChanged,
    };
  });

  const emit = () => {
    if (seq !== null) bus.emit("poke", { seq });
    // After the poke: the clients show the item first, then its section.
    if (unsorted.size > 0) bus.emit("unsorted", { itemIds: [...unsorted] });
    // One event for all the section ops of the call: the worker sorts the
    // auto items again for the new version.
    if (sectionsChanged) bus.emit("sections", {});
  };
  if (pending) pending.push(emit);
  else emit();
  return { results, seq };
}

/** The bus events of applyOps in the transaction of atomically(). */
let pending: (() => void)[] | null = null;

/**
 * Runs `fn` in one transaction (#178). Each applyOps call in `fn` is a part
 * of it: an error rolls back all the ops. applyOps sends its bus events only
 * after the commit, and none after a rollback. The MCP tools use it: a tool
 * call changes all or nothing. better-sqlite3 is synchronous, thus no other
 * code runs while `fn` runs.
 */
export function atomically<T>(db: Db, fn: () => T): T {
  if (pending) return fn();
  const events: (() => void)[] = [];
  pending = events;
  let result: T;
  try {
    result = db.transaction(() => fn());
  } finally {
    pending = null;
  }
  for (const emit of events) emit();
  return result;
}

/**
 * Make each item row a tombstone, with no actor. Each row gets the server
 * HLC as its delete clock (a newer edit brings it back, an older one does
 * not), `now` (server time) in `deletedAt` and `tombstonedAt`, and a new
 * seq. It writes no processed_ops and no activity rows. It returns the last
 * seq, or null if there are no rows. The caller pokes after the
 * transaction. expireCheckedItems() and the purge use it.
 */
export function tombstoneItems(
  tx: Tx,
  rows: readonly Pick<ItemRow, "id" | "clocks">[],
  clock: HlcClock,
  now: Date,
): number | null {
  return bumpItems(tx, rows, (row) => ({
    clocks: { ...row.clocks, deleted: clock.now() },
    deletedAt: now,
    tombstonedAt: now,
  }));
}

/**
 * Give each item a new seq, and write the fields of `set` to it. It returns
 * the last seq, or null if there are no rows.
 */
function bumpItems<R extends { id: string }>(
  tx: Tx,
  rows: readonly R[],
  set: (row: R) => ItemSet = () => ({}),
): number | null {
  let seq: number | null = null;
  for (const row of rows) {
    seq = bumpSeq(tx);
    tx.update(items)
      .set({ ...set(row), seq })
      .where(eq(items.id, row.id))
      .run();
  }
  return seq;
}

/**
 * Delete each checked item whose check is older than EXPIRE_AFTER_DAYS
 * (#112). This is a write-path exception (CLAUDE.md): there is no person to
 * be the actor, thus it writes no processed_ops. It writes one activity
 * row for each item, with `via` "system", no actor, and `notified_at` set,
 * thus the history has it but no push goes (#152). Each row becomes a
 * tombstone (tombstoneItems), thus a newer uncheck or edit brings it back. The normal purge removes the row 30 days
 * later. It returns the number of deleted items.
 */
export function expireCheckedItems(
  options: { db?: Db; clock?: HlcClock; now?: () => number } = {},
): number {
  const db = options.db ?? getDb();
  const clock = options.clock ?? getServerClock();
  const now = new Date((options.now ?? Date.now)());
  const cutoff = new Date(now.getTime() - EXPIRE_AFTER_DAYS * DAY_MS);
  const last = db.transaction((tx) => {
    const rows = tx
      .select({
        id: items.id,
        clocks: items.clocks,
        listId: items.listId,
        name: items.name,
        listName: lists.name,
        listPrivate: lists.private,
        listOwner: lists.createdBy,
      })
      .from(items)
      .innerJoin(lists, eq(lists.id, items.listId))
      .where(
        and(
          eq(items.checked, true),
          isNull(items.deletedAt),
          lt(items.checkedAt, cutoff),
        ),
      )
      .all();
    for (const row of rows) {
      tx.insert(activity)
        .values({
          actorId: null,
          via: "system",
          type: "expireItem",
          listId: row.listId,
          itemId: row.id,
          snapshot: { listName: row.listName, itemName: row.name },
          at: now,
          opAt: now,
          notifiedAt: now,
          privateTo: row.listPrivate ? row.listOwner : null,
        })
        .run();
    }
    return { count: rows.length, seq: tombstoneItems(tx, rows, clock, now) };
  });
  if (last.seq !== null) bus.emit("poke", { seq: last.seq });
  return last.count;
}

/**
 * Write the summary of a list (src/server/summary/). This write does not go
 * through applyOps (CLAUDE.md): the summary comes from the items, not
 * from a person. It gets a seq and a poke, so the clients pull it, but no
 * clocks, no attribution, and no activity row. It writes nothing to a
 * deleted or missing list. It returns true if it wrote the summary.
 */
export function setListSummary(
  listId: string,
  summary: string,
  key: string,
  options: Pick<ApplyOptions, "db"> = {},
): boolean {
  const db = options.db ?? getDb();
  const seq = db.transaction((tx) => {
    const row = tx
      .select({ deletedAt: lists.deletedAt })
      .from(lists)
      .where(eq(lists.id, listId))
      .get();
    if (!row || row.deletedAt) return null;
    const seq = bumpSeq(tx);
    tx.update(lists)
      .set({ summary, summaryKey: key, seq })
      .where(eq(lists.id, listId))
      .run();
    return seq;
  });
  if (seq === null) return false;
  bus.emit("poke", { seq });
  return true;
}

/**
 * Write the sections of the classifier (src/server/sections/). `key` is a
 * sectionKey(): the name and the notes. It writes name_sections, and each
 * item with that key whose section is auto (or not a valid key). A section
 * that a person selected stays. It writes no clock,
 * no activity, and no `updatedAt`: the item does not move in the list. It
 * pokes after the commit. It returns the number of items that it changed.
 *
 * `version` is the catalog version of the request. If the sections changed
 * during the request, the rows keep the old version, and the sweep sorts
 * them again. A section that was deleted in the meantime is skipped.
 * A deleted item stays: a restore takes the section of name_sections.
 */
export function setAutoSections(
  results: readonly { key: string; section: string }[],
  options: Pick<ApplyOptions, "db" | "now"> & { version?: string } = {},
): number {
  const db = options.db ?? getDb();
  const now = new Date((options.now ?? Date.now)());
  let changed = 0;
  const seq = db.transaction((tx) => {
    const catalog = loadCatalog(tx);
    const version = options.version ?? catalog.version;
    let last: number | null = null;
    for (const result of results) {
      if (!catalog.isValid(result.section)) continue;
      const nameKey = nameKeyOf(result.key);
      // A person selected a section for this name during the request: it is
      // for each item of the name.
      const picked = pickedSection(tx, catalog, nameKey);
      const section = picked ?? result.section;
      const memo = tx
        .select({ auto: nameSections.auto })
        .from(nameSections)
        .where(eq(nameSections.nameKey, result.key))
        .get();
      if (!memo || memo.auto) {
        // The answer of Claude, not the selection: Auto must give it.
        const values = {
          section: result.section,
          auto: true,
          version,
          updatedAt: now,
        };
        tx.insert(nameSections)
          .values({ nameKey: result.key, ...values })
          .onConflictDoUpdate({ target: nameSections.nameKey, set: values })
          .run();
      }
      const rows = tx
        .select({
          id: items.id,
          name: items.name,
          notes: items.notes,
          section: items.section,
          sectionAuto: items.sectionAuto,
        })
        .from(items)
        // Only live items: a new seq on a tombstone moves purged_seq up,
        // and each client resets (#119, #179).
        .where(and(eq(items.nameKey, nameKey), isNull(items.deletedAt)))
        .all();
      for (const row of rows) {
        if (!picked && sectionKey(row.name, row.notes) !== result.key) continue;
        const auto = row.sectionAuto || !catalog.isValid(row.section);
        if (!auto || (row.section === section && row.sectionAuto)) continue;
        last = bumpSeq(tx);
        tx.update(items)
          .set({ section, sectionAuto: true, seq: last })
          .where(eq(items.id, row.id))
          .run();
        changed++;
      }
    }
    return last;
  });
  if (seq !== null) bus.emit("poke", { seq });
  return changed;
}

function applyOne(ctx: Ctx, clock: HlcClock, op: Op): OpResult {
  const done = ctx.tx
    .select({ result: processedOps.result, userId: processedOps.userId })
    .from(processedOps)
    .where(eq(processedOps.opId, op.opId))
    .get();
  // The opId belongs to a different user. Refuse it, and keep the first
  // result: a different user must not see or replace it.
  if (done && done.userId !== ctx.actor.id) {
    return { opId: op.opId, status: "rejected", reason: "op_conflict" };
  }
  if (done) {
    return {
      opId: op.opId,
      status: "duplicate",
      original: done.result as StoredResult,
    };
  }

  let outcome: Outcome;
  try {
    clock.receive(op.hlc);
    outcome = dispatch(ctx, op);
  } catch (error) {
    if (!(error instanceof HlcError)) throw error;
    outcome = reject(op, "clock_ahead");
  }

  ctx.tx
    .insert(processedOps)
    .values({
      opId: op.opId,
      userId: ctx.actor.id,
      result: outcome.result,
      processedAt: ctx.now,
    })
    .run();

  // One insert for each row: one insert of many rows can pass the SQLite
  // limit of variables.
  const { owners } = ctx;
  const lateAsk =
    op.type === "askToAdd" &&
    ctx.now.getTime() - opTime(op).getTime() > ASK_LATE_MS;
  for (const row of [outcome.activity ?? []].flat()) {
    if (!owners.has(row.listId)) {
      owners.set(row.listId, privateOwner(ctx.tx, row.listId));
    }
    const privateTo = owners.get(row.listId) ?? null;
    ctx.tx
      .insert(activity)
      .values({
        opId: op.opId,
        actorId: ctx.actor.id,
        via: ctx.via,
        agent: ctx.agent,
        // Only list and item ops make activity rows.
        type: row.type ?? (op.type as ListOpType),
        listId: row.listId,
        itemId: row.itemId ?? null,
        snapshot: row.snapshot,
        // The index of the history finds the moves out of a list (#183).
        fromListId: row.snapshot.fromListId ?? null,
        at: ctx.now,
        opAt: opTime(op),
        privateTo,
        // A change on a private list sends no push (#154), also after a
        // later share. A change through MCP goes to its owner only (#222):
        // the notifier sends it to the actor and to nobody else. A late
        // request to add items sends no push (#224).
        ownerOnly: privateTo !== null && ctx.via === "mcp",
        notifiedAt:
          (privateTo && ctx.via !== "mcp") || lateAsk ? ctx.now : null,
      })
      .run();
  }
  return outcome.result;
}

/**
 * The creator of the list if the list is private, else null (#154). The
 * activity rows of the list get it in `private_to`.
 */
export function privateOwner(tx: Tx, listId: string): string | null {
  const row = tx
    .select({ private: lists.private, createdBy: lists.createdBy })
    .from(lists)
    .where(eq(lists.id, listId))
    .get();
  return row?.private ? row.createdBy : null;
}

function dispatch(ctx: Ctx, op: Op): Outcome {
  switch (op.type) {
    case "createList":
      return createList(ctx, op);
    case "renameList":
    case "deleteList":
    case "restoreList":
      return changeList(ctx, op);
    case "setListPrivate":
      return setListPrivate(ctx, op);
    case "askToAdd":
      return askToAdd(ctx, op);
    case "cancelAsk":
      return cancelAsk(ctx, op);
    case "addItem":
      return addItem(ctx, op);
    case "updateItem":
    case "check":
    case "uncheck":
    case "deleteItem":
    case "restoreItem":
    case "moveItem":
    case "markOutOfStock":
    case "markInStock":
      return changeItem(ctx, op);
    case "clearChecked":
    case "uncheckAll":
    case "checkAll":
      return changeAllItems(ctx, op);
    case "addSection":
    case "updateSection":
    case "deleteSection":
    case "restoreSection":
      // Only an admin edits the store sections (#201). Read in the
      // transaction: a revoke applies at once.
      if (!isAdmin(ctx.actor.id, ctx.tx)) return reject(op, "not_admin");
      return op.type === "addSection"
        ? addSection(ctx, op)
        : changeSection(ctx, op);
  }
}

// Helpers

function reject(op: Op, reason: RejectReason): Outcome {
  return { result: { opId: op.opId, status: "rejected", reason } };
}

function applied(op: Op, changed: boolean, count?: number): StoredResult {
  return {
    opId: op.opId,
    status: "applied",
    changed,
    ...(count !== undefined && { count }),
  };
}

/** True if `hlc` is newer than `clock`. A missing clock is the oldest. */
function newer(hlc: string, clock: string | undefined): boolean {
  return clock === undefined || hlc > clock;
}

/** The time of the op: the wall time of its HLC. */
function opTime(op: Op): Date {
  return new Date(parse(op.hlc).wall);
}

/** The next seq of the server. Each write that a client must pull gets one. */
export function bumpSeq(tx: Tx): number {
  return tx.get<{ value: number }>(
    sql`INSERT INTO server_seq (id, value) VALUES (1, 1)
        ON CONFLICT (id) DO UPDATE SET value = value + 1
        RETURNING value`,
  ).value;
}

function nextSeq(ctx: Ctx): number {
  ctx.lastSeq = bumpSeq(ctx.tx);
  return ctx.lastSeq;
}

/** The fields that a write sets on each changed list or item. */
function stamp(ctx: Ctx, op: Op, previous: Date) {
  return { seq: nextSeq(ctx), ...changedBy(ctx, op, previous) };
}

/** Who changed the row, and when. A section has no seq. */
function changedBy(ctx: Ctx, op: Op, previous: Date) {
  const time = opTime(op);
  return {
    updatedBy: ctx.actor.id,
    updatedVia: ctx.via,
    updatedAgent: ctx.agent,
    updatedAt: time > previous ? time : previous,
  };
}

/** The clock and the field of the deleted state: a list, an item, a section. */
type DeleteClocks = { deleted?: string };
type DeleteSet = { deletedAt?: Date | null };

/**
 * Write deleted = false at `hlc`, if `hlc` is newer than the delete clock. A
 * deleted row comes back.
 */
function markAlive(
  clocks: DeleteClocks,
  deletedAt: Date | null,
  set: DeleteSet,
  hlc: string,
) {
  if (!newer(hlc, clocks.deleted)) return;
  clocks.deleted = hlc;
  if (deletedAt) set.deletedAt = null;
}

/** Write deleted = true at the op HLC, if it is newer than the delete clock. */
function markDeleted(
  clocks: DeleteClocks,
  deletedAt: Date | null,
  set: DeleteSet,
  op: Op,
) {
  if (!newer(op.hlc, clocks.deleted)) return;
  clocks.deleted = op.hlc;
  if (!deletedAt) set.deletedAt = opTime(op);
}

function getList(ctx: Ctx, id: string): ListRow | undefined {
  return ctx.tx.select().from(lists).where(eq(lists.id, id)).get();
}

/**
 * The list, if the actor can see it (#154): a shared list, or a private
 * list of the actor. A private list of another user is "not found", the
 * same as a list that does not exist.
 */
function getVisibleList(ctx: Ctx, id: string): ListRow | undefined {
  const row = getList(ctx, id);
  return row && canSee(ctx.actor.id, row) ? row : undefined;
}

/** True if the user can see the list (#154). */
export function canSee(
  userId: string,
  list: Pick<ListRow, "private" | "createdBy">,
): boolean {
  return !list.private || list.createdBy === userId;
}

function getItem(ctx: Ctx, id: string): ItemRow | undefined {
  return ctx.tx.select().from(items).where(eq(items.id, id)).get();
}

/**
 * A new delete gets the server time in `tombstonedAt`, and a restore clears
 * it. The purge uses the server time, not the op time (#101).
 */
function markTombstone(ctx: Ctx, set: ListSet | ItemSet) {
  if (set.deletedAt instanceof Date) set.tombstonedAt = ctx.now;
  else if (set.deletedAt === null) set.tombstonedAt = null;
}

/**
 * Save the new clocks, and the fields in `set` if there are any. A changed
 * list or item gets a stamp and markTombstone. A changed section gets a seq
 * (for the poke: the pull sends the sections with a new tag), and makes the
 * catalog of the transaction old. It returns true if `set` has fields.
 */
function save(ctx: Ctx, op: Op, target: SaveTarget): boolean {
  const changed = Object.keys(target.set).length > 0;
  if (isSection(target)) {
    const { row, set, clocks } = target;
    ctx.tx
      .update(storeSections)
      .set(
        changed
          ? { ...set, clocks, ...changedBy(ctx, op, row.updatedAt) }
          : { clocks },
      )
      .where(eq(storeSections.key, row.key))
      .run();
    if (changed) sectionsChanged(ctx);
    return changed;
  }
  const { table, row, set, clocks } = target;
  markTombstone(ctx, set);
  ctx.tx
    .update(table)
    .set(
      changed
        ? { ...set, clocks, ...stamp(ctx, op, row.updatedAt) }
        : { clocks },
    )
    .where(eq(table.id, row.id))
    .run();
  return changed;
}

/** The row of a save, with its table, its new fields, and its new clocks. */
type SaveTarget =
  | { table: typeof lists; row: ListRow; set: ListSet; clocks: ListClocks }
  | { table: typeof items; row: ItemRow; set: ItemSet; clocks: ItemClocks }
  | {
      table: typeof storeSections;
      row: SectionRow;
      set: SectionSet;
      clocks: SectionClocks;
    };

function isSection(
  target: SaveTarget,
): target is Extract<SaveTarget, { row: SectionRow }> {
  return target.table === storeSections;
}

// Lists

function createList(ctx: Ctx, op: OpOf<"createList">): Outcome {
  const { listId, name } = op.args;
  if (getList(ctx, listId)) return reject(op, "list_exists");
  // The ID of a purged private list of another person. With this ID, the
  // user could make that history their own (setListPrivate).
  const taken = ctx.tx
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(eq(activity.listId, listId), ne(activity.privateTo, ctx.actor.id)),
    )
    .limit(1)
    .get();
  if (taken) return reject(op, "list_exists");

  const time = opTime(op);
  ctx.tx
    .insert(lists)
    .values({
      id: listId,
      name,
      private: op.args.private,
      createdBy: ctx.actor.id,
      createdAt: time,
      clocks: { name: op.hlc, deleted: op.hlc, private: op.hlc },
      ...stamp(ctx, op, time),
    })
    .run();
  return {
    result: applied(op, true),
    activity: { listId, snapshot: { listName: name } },
  };
}

function changeList(
  ctx: Ctx,
  op: OpOf<"renameList" | "deleteList" | "restoreList">,
): Outcome {
  const row = getVisibleList(ctx, op.args.listId);
  if (!row) return reject(op, "list_not_found");

  const set: ListSet = {};
  const clocks: ListClocks = { ...row.clocks };
  switch (op.type) {
    case "renameList":
      if (newer(op.hlc, clocks.name)) {
        clocks.name = op.hlc;
        if (row.name !== op.args.name) set.name = op.args.name;
      }
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    case "deleteList":
      markDeleted(clocks, row.deletedAt, set, op);
      break;
    case "restoreList":
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
  }

  const changed = save(ctx, op, { table: lists, row, set, clocks });
  if (!changed) return { result: applied(op, false) };

  const snapshot: ActivitySnapshot = { listName: set.name ?? row.name };
  if (set.name !== undefined) snapshot.oldName = row.name;
  // The items that the delete hides. The items do not change.
  const count =
    op.type === "deleteList"
      ? ctx.tx
          .select({ n: sql<number>`count(*)` })
          .from(items)
          .where(and(eq(items.listId, row.id), isNull(items.deletedAt)))
          .get()!.n
      : undefined;
  return {
    result: applied(op, true, count),
    activity: { listId: row.id, snapshot },
  };
}

/**
 * Make a list private, or share it again (#154). Only the creator can.
 *
 * - Private: the other users must lose the list and its items, also on a
 *   device that has them. Thus `purged_seq` goes to the seq of this write,
 *   and each client resets one time: the reset deletes each row that it
 *   does not get.
 * - Shared: each live item gets a new seq, thus the other users pull them.
 *
 * Each activity row of the list gets the new `private_to`: the history
 * follows the privacy now.
 */
function setListPrivate(ctx: Ctx, op: OpOf<"setListPrivate">): Outcome {
  const row = getVisibleList(ctx, op.args.listId);
  if (!row) return reject(op, "list_not_found");
  if (row.createdBy !== ctx.actor.id) return reject(op, "not_owner");

  const set: ListSet = {};
  const clocks: ListClocks = { ...row.clocks };
  if (newer(op.hlc, clocks.private)) {
    clocks.private = op.hlc;
    if (row.private !== op.args.private) set.private = op.args.private;
  }
  const changed = save(ctx, op, { table: lists, row, set, clocks });
  if (!changed) return { result: applied(op, false) };

  if (op.args.private) {
    const seq = ctx.lastSeq!;
    ctx.tx
      .update(serverSeq)
      .set({ purgedSeq: sql`max(${serverSeq.purgedSeq}, ${seq})` })
      .where(eq(serverSeq.id, 1))
      .run();
  } else {
    // Only live items: the other users do not need the tombstones, and a
    // new seq on a tombstone moves purged_seq up at the purge (#179).
    const rows = ctx.tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.listId, row.id), isNull(items.deletedAt)))
      .all();
    ctx.lastSeq = bumpItems(ctx.tx, rows) ?? ctx.lastSeq;
  }
  ctx.tx
    .update(activity)
    .set({ privateTo: op.args.private ? row.createdBy : null })
    .where(eq(activity.listId, row.id))
    .run();
  // The next activity rows of the list get the new owner.
  ctx.owners.delete(row.id);

  return {
    result: applied(op, true),
    activity: {
      listId: row.id,
      snapshot: { listName: row.name, private: op.args.private },
    },
  };
}

/**
 * Ask the other people to add items to the lists (#224). It writes one
 * activity row for each list, and changes no list data: no seq and no
 * poke. It skips a list that the actor cannot see, a deleted list, a
 * private list, and a list in the cooldown. A list can change between the
 * dialog and the op, thus a skip does not reject the op.
 */
function askToAdd(ctx: Ctx, op: OpOf<"askToAdd">): Outcome {
  const since = new Date(ctx.now.getTime() - ASK_COOLDOWN_MS);
  const rows: ActivityRow[] = [];
  for (const listId of op.args.listIds) {
    const list = getVisibleList(ctx, listId);
    if (!list || list.deletedAt || list.private) continue;
    const recent = ctx.tx
      .select({ id: activity.id })
      .from(activity)
      .where(
        and(
          eq(activity.listId, listId),
          eq(activity.type, "askToAdd"),
          eq(activity.actorId, ctx.actor.id),
          gt(activity.at, since),
        ),
      )
      .get();
    if (recent) continue;
    rows.push({ listId, snapshot: { listName: list.name } });
  }
  return {
    result: applied(op, rows.length > 0, rows.length),
    activity: rows,
  };
}

/**
 * Cancel the requests of the actor about the lists that did not go out
 * (#228): delete their activity rows with no `notified_at`. The request is
 * not in the history, and the cooldown does not apply: the person can ask
 * again at once. The other lists of the request still go out. The notifier
 * sends only the rows that it marks, thus a cancel during its tick is safe.
 */
function cancelAsk(ctx: Ctx, op: OpOf<"cancelAsk">): Outcome {
  let count = 0;
  for (const listId of op.args.listIds) {
    count += ctx.tx
      .delete(activity)
      .where(
        and(
          eq(activity.listId, listId),
          eq(activity.type, "askToAdd"),
          eq(activity.actorId, ctx.actor.id),
          isNull(activity.notifiedAt),
        ),
      )
      .run().changes;
  }
  return { result: applied(op, count > 0, count) };
}

// Items

function addItem(ctx: Ctx, op: OpOf<"addItem">): Outcome {
  const { itemId, listId, name, quantity, notes, url, section } = op.args;
  const list = getVisibleList(ctx, listId);
  if (!list) return reject(op, "list_not_found");
  if (list.deletedAt) return reject(op, "list_deleted");
  if (getItem(ctx, itemId)) return reject(op, "item_exists");

  const key = nameKey(name);
  const match = ctx.tx
    .select()
    .from(items)
    .where(
      and(
        eq(items.listId, listId),
        eq(items.nameKey, key),
        isNull(items.deletedAt),
      ),
    )
    .orderBy(items.createdAt, items.id)
    .get();

  if (match) {
    // The name is on the list. Do not add a second row. Uncheck the item if
    // it is checked: the person wants to buy it again.
    const set: ItemSet = {};
    const clocks: ItemClocks = { ...match.clocks };
    writeChecked(match, set, clocks, op, false);
    markAlive(clocks, match.deletedAt, set, op.hlc);
    const unchecked = set.checked === false;
    // A section in the add is a selection of the person (null is Auto, the
    // same as no section: it does not change the item).
    if (catalogOf(ctx).isValid(section) && newer(op.hlc, clocks.section)) {
      clocks.section = op.hlc;
      pickSection(ctx, match, set, section!);
    }
    const changed = save(ctx, op, { table: items, row: match, set, clocks });
    // The add only unchecked the item. Collapse counts it as an uncheck
    // (#133). A section-only change sends no push.
    return {
      result: { opId: op.opId, status: "merged", into: match.id, changed },
      activity: unchecked
        ? {
            listId,
            itemId: match.id,
            snapshot: {
              listName: list.name,
              itemName: match.name,
              unchecked: true,
            },
          }
        : undefined,
    };
  }

  const time = opTime(op);
  const clocks: ItemClocks = {
    listId: op.hlc,
    name: op.hlc,
    quantity: op.hlc,
    notes: op.hlc,
    url: op.hlc,
    checked: op.hlc,
    deleted: op.hlc,
    outOfStock: op.hlc,
    section: op.hlc,
  };
  const catalog = catalogOf(ctx);
  const picked = catalog.isValid(section);
  const itemSection = picked
    ? section!
    : lookupSection(ctx.tx, catalog, sectionKey(name, notes));
  if (picked) savePickedSection(ctx.tx, catalog, key, section!, ctx.now);
  else if (itemSection === null) ctx.unsorted.add(itemId);
  ctx.tx
    .insert(items)
    .values({
      id: itemId,
      listId,
      name,
      nameKey: key,
      quantity,
      notes,
      url,
      checked: false,
      section: itemSection,
      sectionAuto: !picked,
      createdBy: ctx.actor.id,
      createdAt: time,
      clocks,
      ...stamp(ctx, op, time),
    })
    .run();
  return {
    result: applied(op, true),
    activity: {
      listId,
      itemId,
      // The values let collapse find a delete and an add of the same item
      // (#133).
      snapshot: { listName: list.name, itemName: name, quantity, notes, url },
    },
  };
}

/** A person selected a section for the item. */
function pickSection(ctx: Ctx, row: ItemRow, set: ItemSet, section: string) {
  if (row.section !== section) set.section = section;
  if (row.sectionAuto) set.sectionAuto = false;
  savePickedSection(
    ctx.tx,
    catalogOf(ctx),
    set.nameKey ?? row.nameKey,
    section,
    ctx.now,
  );
}

/**
 * The item goes back to Auto: the section of its name and notes, or no
 * section (then the classifier sorts it).
 */
function autoSection(ctx: Ctx, row: ItemRow, set: ItemSet) {
  const found = lookupSection(
    ctx.tx,
    catalogOf(ctx),
    sectionKey(set.name ?? row.name, set.notes ?? row.notes),
  );
  if (row.section !== found) set.section = found;
  if (!row.sectionAuto) set.sectionAuto = true;
  if (found === null) ctx.unsorted.add(row.id);
}

/** The fields of updateItem that have a value and their own clock. */
const EDIT_FIELDS = ["name", "quantity", "notes", "url"] as const;

/** True if the change of an item is only its section. */
function onlySection(set: ItemSet): boolean {
  const keys = Object.keys(set);
  return (
    keys.length > 0 &&
    keys.every((key) => key === "section" || key === "sectionAuto")
  );
}

/**
 * An edit or a move of a checked item also unchecks it (#112): the person
 * is going to buy it again. Only when the op changed the item, and only if
 * the op is newer than the check clock.
 */
function uncheckOnChange(
  row: ItemRow,
  set: ItemSet,
  clocks: ItemClocks,
  op: Op,
) {
  if (row.checked) writeChecked(row, set, clocks, op, false);
}

/**
 * Write `checked` at the op HLC, if the HLC is newer than the check clock.
 * Each change of `checked` goes through here (#150).
 */
function writeChecked(
  row: ItemRow,
  set: ItemSet,
  clocks: ItemClocks,
  op: Op,
  checked: boolean,
) {
  if (!newer(op.hlc, clocks.checked)) return;
  clocks.checked = op.hlc;
  if (row.checked === checked) return;
  set.checked = checked;
  set.checkedAt = checked ? opTime(op) : null;
  set.uncheckedAt = checked ? null : opTime(op);
}

/**
 * Write "in stock" at the op HLC, if the HLC is newer than the stock clock
 * (#131). A check and a check all always do this, thus the result is the
 * same in each order of arrival. A move does it only when it changed the
 * list, the same as uncheckOnChange.
 */
function restock(row: ItemRow, set: ItemSet, clocks: ItemClocks, op: Op) {
  if (!newer(op.hlc, clocks.outOfStock)) return;
  clocks.outOfStock = op.hlc;
  if (row.outOfStockAt) set.outOfStockAt = null;
}

function changeItem(
  ctx: Ctx,
  op: OpOf<
    | "updateItem"
    | "check"
    | "uncheck"
    | "deleteItem"
    | "restoreItem"
    | "moveItem"
    | "markOutOfStock"
    | "markInStock"
  >,
): Outcome {
  const row = getItem(ctx, op.args.itemId);
  // An item on a list that the actor cannot see is "not found" (#154).
  const source = row && getVisibleList(ctx, row.listId);
  if (!row || !source) return reject(op, "item_not_found");

  let target: ListRow | undefined;
  if (op.type === "moveItem") {
    target = getVisibleList(ctx, op.args.toListId);
    if (!target) return reject(op, "list_not_found");
    if (target.deletedAt) return reject(op, "list_deleted");
    // A move never takes an item across the privacy line (#154): copy it.
    if (target.private !== source.private) {
      return reject(op, "privacy_mismatch");
    }
  }

  const set: ItemSet = {};
  const clocks: ItemClocks = { ...row.clocks };
  switch (op.type) {
    case "updateItem": {
      const { fields } = op.args;
      for (const field of EDIT_FIELDS) {
        const value = fields[field];
        if (value === undefined || !newer(op.hlc, clocks[field])) continue;
        clocks[field] = op.hlc;
        if (row[field] !== value) Object.assign(set, { [field]: value });
      }
      if (set.name !== undefined) set.nameKey = nameKey(set.name);
      const { section } = fields;
      // A change of the section only does not uncheck the item.
      const edited = Object.keys(set).length > 0;
      if (section !== undefined && newer(op.hlc, clocks.section)) {
        clocks.section = op.hlc;
        if (catalogOf(ctx).isValid(section)) {
          pickSection(ctx, row, set, section!);
        } else if (!row.sectionAuto) {
          forgetPickedSection(ctx.tx, set.nameKey ?? row.nameKey);
          autoSection(ctx, row, set);
        }
      } else if (
        row.sectionAuto &&
        sectionKey(set.name ?? row.name, set.notes ?? row.notes) !==
          sectionKey(row.name, row.notes)
      ) {
        // A new name or new notes: the old section may be wrong.
        autoSection(ctx, row, set);
      }
      if (edited) uncheckOnChange(row, set, clocks, op);
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    }
    case "check":
    case "uncheck": {
      const checked = op.type === "check";
      writeChecked(row, set, clocks, op, checked);
      // An item in the cart is in stock (#131).
      if (checked) restock(row, set, clocks, op);
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    }
    case "markOutOfStock":
      if (newer(op.hlc, clocks.outOfStock)) {
        clocks.outOfStock = op.hlc;
        if (!row.outOfStockAt) set.outOfStockAt = opTime(op);
      }
      // The person did not get it: it is not in the cart. Always write the
      // check clock, as a check writes the stock clock. Thus the result is
      // the same in each order of arrival.
      writeChecked(row, set, clocks, op, false);
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    case "markInStock":
      restock(row, set, clocks, op);
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    case "deleteItem":
      markDeleted(clocks, row.deletedAt, set, op);
      break;
    case "restoreItem":
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    case "moveItem":
      if (newer(op.hlc, clocks.listId)) {
        clocks.listId = op.hlc;
        if (row.listId !== op.args.toListId) set.listId = op.args.toListId;
      }
      // The item was out of stock at the other store, not at this one.
      if (set.listId !== undefined) {
        uncheckOnChange(row, set, clocks, op);
        restock(row, set, clocks, op);
      }
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
  }

  // setAutoSections skips a deleted item: an auto item that comes back
  // takes the section of now (#179).
  const revived = row.deletedAt && set.deletedAt === null;
  if (revived && row.sectionAuto && set.sectionAuto !== false) {
    autoSection(ctx, row, set);
  }
  const changed = save(ctx, op, { table: items, row, set, clocks });
  if (!changed) return { result: applied(op, false) };
  // A section-only change: no activity row, thus no push (store sections).
  if (op.type === "updateItem" && onlySection(set)) {
    return { result: applied(op, true) };
  }

  // A move that did not change the list (it lost on its clock, or the item
  // is on that list) changed only the deleted state: it is a restore, on
  // the list where the item is (#118).
  // `source` is still the list of the row: an item op does not change it.
  if (op.type === "moveItem" && set.listId === undefined) {
    return {
      result: applied(op, true),
      activity: {
        type: "restoreItem",
        listId: row.listId,
        itemId: row.id,
        snapshot: { listName: source.name, itemName: row.name },
      },
    };
  }

  const list = target ?? source;
  const snapshot: ActivitySnapshot = {
    listName: list.name,
    itemName: set.name ?? row.name,
  };
  if (op.type === "moveItem") {
    snapshot.fromListName = source.name;
    snapshot.fromListId = row.listId;
  }
  if (set.name !== undefined) snapshot.oldName = row.name;
  if (set.checked === false && op.type !== "uncheck") snapshot.unchecked = true;
  if (set.outOfStockAt === null && op.type !== "markInStock") {
    snapshot.inStock = true;
  }
  if (op.type === "updateItem") {
    const fields = EDIT_FIELDS.filter((field) => set[field] !== undefined);
    if (fields.length > 0) snapshot.fields = fields;
    // The values before and after, for collapse: an edit back to the first
    // value is no change (#133).
    if (set.quantity !== undefined) {
      snapshot.oldQuantity = row.quantity;
      snapshot.quantity = set.quantity;
    }
    if (set.notes !== undefined) {
      snapshot.oldNotes = row.notes;
      snapshot.notes = set.notes;
    }
    if (set.url !== undefined) {
      snapshot.oldUrl = row.url;
      snapshot.url = set.url;
    }
  }
  // The item before the delete. Collapse compares it with a new add of the
  // same name (#133).
  if (op.type === "deleteItem") {
    snapshot.quantity = row.quantity;
    snapshot.notes = row.notes;
    snapshot.url = row.url;
    if (row.checked) snapshot.checked = true;
    if (row.outOfStockAt) snapshot.outOfStock = true;
  }
  return {
    result: applied(op, true),
    activity: { listId: list.id, itemId: row.id, snapshot },
  };
}

/**
 * clearChecked deletes, and uncheckAll unchecks, each item that is checked
 * with a check older than the op. checkAll (#67) checks each item that is
 * not checked, with an uncheck older than the op, and marks it in stock
 * (#131). An item that someone checked or unchecked after the op HLC stays:
 * the person did not see that change. An item added after the op stays
 * too, because addItem sets its check clock.
 */
function changeAllItems(
  ctx: Ctx,
  op: OpOf<"clearChecked" | "uncheckAll" | "checkAll">,
): Outcome {
  const list = getVisibleList(ctx, op.args.listId);
  if (!list) return reject(op, "list_not_found");
  if (list.deletedAt) return reject(op, "list_deleted");

  const rows = ctx.tx
    .select()
    .from(items)
    .where(
      and(
        eq(items.listId, list.id),
        eq(items.checked, op.type !== "checkAll"),
        isNull(items.deletedAt),
      ),
    )
    .orderBy(items.id)
    .all();

  // One activity row for each item, thus collapse can cancel the changes
  // of one item, for example the undo of this op (#133).
  const changed: ActivityRow[] = [];
  for (const row of rows) {
    if (!newer(op.hlc, row.clocks.checked)) continue;
    const set: ItemSet = {};
    const clocks: ItemClocks = { ...row.clocks };
    if (op.type === "clearChecked") {
      // A later edit of the item (a newer delete clock) keeps it.
      if (!newer(op.hlc, clocks.deleted)) continue;
      clocks.deleted = op.hlc;
      set.deletedAt = opTime(op);
    } else {
      const checked = op.type === "checkAll";
      writeChecked(row, set, clocks, op, checked);
      if (checked) restock(row, set, clocks, op);
      markAlive(clocks, row.deletedAt, set, op.hlc);
    }
    if (!save(ctx, op, { table: items, row, set, clocks })) continue;
    const snapshot: ActivitySnapshot = {
      listName: list.name,
      itemName: row.name,
    };
    if (set.outOfStockAt === null) snapshot.inStock = true;
    changed.push({ listId: list.id, itemId: row.id, snapshot });
  }

  if (changed.length === 0) return { result: applied(op, false, 0) };
  return { result: applied(op, true, changed.length), activity: changed };
}

// Store sections

type SectionRow = typeof storeSections.$inferSelect;
type SectionSet = Partial<typeof storeSections.$inferInsert>;

function getSection(ctx: Ctx, key: string): SectionRow | undefined {
  return ctx.tx
    .select()
    .from(storeSections)
    .where(eq(storeSections.key, key))
    .get();
}

/** A live section with the same label (case-insensitive), not `except`. */
function sectionWithLabel(
  ctx: Ctx,
  label: string,
  except?: string,
): SectionRow | undefined {
  const key = labelKey(label);
  return ctx.tx
    .select()
    .from(storeSections)
    .where(isNull(storeSections.deletedAt))
    .all()
    .find((row) => row.key !== except && labelKey(row.label) === key);
}

/** True if the two lists of hints are the same, in the same order. */
function sameHints(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((hint, i) => hint === b[i]);
}

/** Write the label and the hints of an op, each if its HLC is newer. */
function writeSectionFields(
  op: Op,
  row: SectionRow | undefined,
  set: SectionSet,
  clocks: SectionClocks,
  fields: { label?: string; hints?: readonly string[] },
) {
  if (fields.label !== undefined && newer(op.hlc, clocks.label)) {
    clocks.label = op.hlc;
    if (row?.label !== fields.label) set.label = fields.label;
  }
  if (fields.hints !== undefined && newer(op.hlc, clocks.hints)) {
    clocks.hints = op.hlc;
    const hints = cleanHints(fields.hints);
    if (!row || !sameHints(row.hints, hints)) set.hints = hints;
  }
}

function sectionsChanged(ctx: Ctx) {
  nextSeq(ctx);
  ctx.catalog = null;
  ctx.sectionsChanged = true;
}

/**
 * Add a section. A live section with the same label gets the add
 * ("merged", `into` is its key). The key of a deleted section brings that
 * section back, with the label and the hints of the add. The key of a live
 * section with a different label is "section_exists".
 */
function addSection(ctx: Ctx, op: OpOf<"addSection">): Outcome {
  const { key, label, hints } = op.args;
  const same = sectionWithLabel(ctx, label);
  if (same && same.key !== key) {
    return {
      result: {
        opId: op.opId,
        status: "merged",
        into: same.key,
        changed: false,
      },
    };
  }
  const row = getSection(ctx, key);
  if (!row) {
    const time = opTime(op);
    ctx.tx
      .insert(storeSections)
      .values({
        key,
        label,
        hints: cleanHints(hints),
        createdAt: ctx.now,
        updatedBy: ctx.actor.id,
        updatedAt: time,
        updatedVia: ctx.via,
        updatedAgent: ctx.agent,
        clocks: { label: op.hlc, hints: op.hlc, deleted: op.hlc },
      })
      .run();
    sectionsChanged(ctx);
    return { result: applied(op, true) };
  }
  if (!row.deletedAt && labelKey(row.label) !== labelKey(label)) {
    return reject(op, "section_exists");
  }
  const set: SectionSet = {};
  const clocks: SectionClocks = { ...row.clocks };
  writeSectionFields(op, row, set, clocks, { label, hints });
  markAlive(clocks, row.deletedAt, set, op.hlc);
  return {
    result: applied(
      op,
      save(ctx, op, { table: storeSections, row, set, clocks }),
    ),
  };
}

function changeSection(
  ctx: Ctx,
  op: OpOf<"updateSection" | "deleteSection" | "restoreSection">,
): Outcome {
  const row = getSection(ctx, op.args.key);
  if (!row) return reject(op, "section_not_found");
  const set: SectionSet = {};
  const clocks: SectionClocks = { ...row.clocks };
  switch (op.type) {
    case "updateSection": {
      const { label } = op.args.fields;
      if (
        label !== undefined &&
        newer(op.hlc, clocks.label) &&
        sectionWithLabel(ctx, label, row.key)
      ) {
        return reject(op, "section_exists");
      }
      // The edit brings the section back: its label must be free, as in a
      // restore (#179). A new label is newer here, thus it is the label.
      if (
        row.deletedAt &&
        newer(op.hlc, clocks.deleted) &&
        sectionWithLabel(ctx, label ?? row.label, row.key)
      ) {
        return reject(op, "section_exists");
      }
      writeSectionFields(op, row, set, clocks, op.args.fields);
      // An edit is newer than a delete: the section comes back, as an item.
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
    }
    case "deleteSection":
      markDeleted(clocks, row.deletedAt, set, op);
      break;
    case "restoreSection":
      if (row.deletedAt && sectionWithLabel(ctx, row.label, row.key)) {
        return reject(op, "section_exists");
      }
      markAlive(clocks, row.deletedAt, set, op.hlc);
      break;
  }
  const changed = save(ctx, op, { table: storeSections, row, set, clocks });
  if (!changed) return { result: applied(op, false) };
  if (op.type === "deleteSection") {
    return { result: applied(op, true, resetSectionItems(ctx, row.key)) };
  }
  return { result: applied(op, true) };
}

/**
 * The section was deleted: each live item with it goes back to Auto, also an
 * item where a person selected it, and the classifier sorts it again. The
 * rows of the section in name_sections go too. It writes no clock, no
 * activity row, and no `updatedAt`, as setAutoSections. It returns the
 * number of items that the actor can see, on live lists (#179): the same
 * count as list_sections. The items on the private lists of another user
 * do not count, else the count tells about them.
 */
function resetSectionItems(ctx: Ctx, key: string): number {
  const rows = ctx.tx
    .select({
      id: items.id,
      listDeleted: lists.deletedAt,
      private: lists.private,
      createdBy: lists.createdBy,
    })
    .from(items)
    .innerJoin(lists, eq(lists.id, items.listId))
    .where(and(eq(items.section, key), isNull(items.deletedAt)))
    .all();
  const seq = bumpItems(ctx.tx, rows, () => ({
    section: null,
    sectionAuto: true,
  }));
  ctx.lastSeq = seq ?? ctx.lastSeq;
  for (const row of rows) ctx.unsorted.add(row.id);
  forgetSection(ctx.tx, key);
  return rows.filter(
    (row) => row.listDeleted === null && canSee(ctx.actor.id, row),
  ).length;
}
