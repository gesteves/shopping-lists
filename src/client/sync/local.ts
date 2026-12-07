// Local writes and the view rebuild. Each function runs in one Dexie
// transaction.
import { HlcClock, MAX_DRIFT_MS, parse, serialize } from "@/shared/hlc";
import { opSchema, type Op, type OpRequest } from "@/shared/ops";
import type { PullResponse } from "@/shared/sync";
import type { EntityTable } from "dexie";
import { nameKey } from "@/shared/names";
import {
  getMeta,
  setMeta,
  withNameKey,
  type ClientDb,
  type MetaValues,
  type OutboxEntry,
} from "../db";
import { applyLocal, type LocalState } from "./apply";

/** An op without its envelope: mutate() adds opId, clientId, and hlc. */
export type { OpRequest };

/** The client ID of this browser. It makes one if there is none. */
export async function ensureClientId(db: ClientDb): Promise<string> {
  return db.transaction("rw", db.meta, async () => {
    const id = await getMeta(db, "clientId");
    if (id) return id;
    const created = crypto.randomUUID();
    await setMeta(db, "clientId", created);
    return created;
  });
}

/**
 * The clock of this device as the server sees it: the device time plus the
 * stored offset (#115). A device clock that is slow or fast then gives the
 * server time. Read it in a transaction on `meta`.
 */
async function localNow(db: ClientDb): Promise<() => number> {
  const offset = (await getMeta(db, "clockOffset")) ?? 0;
  return () => Date.now() + offset;
}

/**
 * The stored offset stays if the new one is not more than this far from it.
 * Each response gives a slightly different offset (the network time), and
 * a write at each pull makes the list index read again (#183). The offset
 * is not more correct than the network time.
 */
export const CLOCK_OFFSET_SLACK_MS = 1000;

/** Keep the offset from the server time of a push or a pull response. */
export async function saveClockOffset(db: ClientDb, serverNow: number) {
  if (!Number.isFinite(serverNow)) return;
  const offset = Math.round(serverNow - Date.now());
  const stored = await getMeta(db, "clockOffset");
  if (
    stored !== undefined &&
    Math.abs(offset - stored) <= CLOCK_OFFSET_SLACK_MS
  )
    return;
  await setMeta(db, "clockOffset", offset);
}

/**
 * Write a meta value only if it changed. A write starts each live query that
 * reads the key, also with the same value (#183).
 */
async function setMetaIfChanged<K extends keyof MetaValues>(
  db: ClientDb,
  key: K,
  value: MetaValues[K],
) {
  if (sameValue(await getMeta(db, key), value)) return;
  await setMeta(db, key, value);
}

/**
 * The clock of this browser, from the meta table. Read and write it only in
 * a transaction on `meta`: then two tabs cannot give the same HLC. The
 * default `now` is localNow().
 *
 * If the stored HLC is more than MAX_DRIFT_MS after `now`, it came from a
 * clock that was too far ahead, and the server refuses each op after it.
 * Thus the clock starts again from `now`. The check uses the server time,
 * not the device time: on a slow device, an HLC from a pull is not ahead
 * (#115).
 */
export async function loadClock(
  db: ClientDb,
  now?: () => number,
): Promise<{ clientId: string; clock: HlcClock }> {
  const clientId = await ensureClientId(db);
  const clockNow = now ?? (await localNow(db));
  let last = await getMeta(db, "hlc");
  if (last !== undefined && parse(last).wall - clockNow() > MAX_DRIFT_MS) {
    last = serialize({
      wall: Math.floor(clockNow()),
      counter: 0,
      node: clientId,
    });
  }
  return { clientId, clock: new HlcClock(clientId, last, clockNow) };
}

/**
 * Stamp outbox ops again with a new opId and a new HLC, after the server
 * refused them with `clock_ahead`. The time is `serverNow` if the device
 * clock is after it. Each op keeps its place in the outbox.
 */
export async function restampOps(
  db: ClientDb,
  seqs: number[],
  serverNow: number,
): Promise<void> {
  await db.transaction("rw", [db.meta, db.outbox], async () => {
    const local = await localNow(db);
    const { clock } = await loadClock(db, () => Math.min(local(), serverNow));
    for (const seq of seqs) {
      const entry = await db.outbox.get(seq);
      if (!entry) continue;
      const op = opSchema.parse({
        ...entry.op,
        opId: crypto.randomUUID(),
        hlc: clock.now(),
      });
      await db.outbox.update(seq, { opId: op.opId, op, restamped: true });
    }
    await setMeta(db, "hlc", clock.last);
  });
}

/**
 * Apply an op to the view and add it to the outbox, in one transaction. It
 * throws a ZodError if the op is not valid, and then writes nothing.
 *
 * `forUser` is the user of the page. The entry keeps it: a reset for that
 * user keeps the entry (#115). The default is the stored user.
 */
export async function mutateLocal(
  db: ClientDb,
  request: OpRequest,
  forUser?: string,
): Promise<Op> {
  return db.transaction(
    "rw",
    [db.meta, db.outbox, db.lists, db.items, db.sections],
    async () => {
      const { clientId, clock } = await loadClock(db);
      const op = opSchema.parse({
        opId: crypto.randomUUID(),
        clientId,
        hlc: clock.now(),
        ...request,
      });
      await setMeta(db, "hlc", clock.last);
      const userId = forUser ?? (await getMeta(db, "userId")) ?? "";
      await db.outbox.add({ opId: op.opId, op, userId });

      const state: LocalState = {
        lists: new Map((await db.lists.toArray()).map((l) => [l.id, l])),
        items: new Map(),
        sections: new Map((await db.sections.toArray()).map((s) => [s.key, s])),
      };
      const rows =
        "itemId" in op.args && op.type !== "addItem"
          ? [await db.items.get(op.args.itemId)]
          : "listId" in op.args
            ? await db.items.where("listId").equals(op.args.listId).toArray()
            : op.type === "deleteSection"
              ? await db.items
                  .filter((i) => i.section === op.args.key)
                  .toArray()
              : [];
      // An add or a rename takes the section of its name from each list
      // (localSection), thus load the items with the name too (#182).
      const name =
        op.type === "addItem"
          ? op.args.name
          : op.type === "updateItem"
            ? (op.args.fields.name ?? rows[0]?.name)
            : undefined;
      if (name !== undefined) {
        rows.push(
          ...(await db.items.where("nameKey").equals(nameKey(name)).toArray()),
        );
      }
      for (const row of rows) if (row) state.items.set(row.id, row);

      const changed = applyLocal(state, op, userId);
      await db.lists.bulkPut(
        [...changed.lists].map((id) => state.lists.get(id)!),
      );
      await db.items.bulkPut(
        [...changed.items].map((id) => withNameKey(state.items.get(id)!)),
      );
      await db.sections.bulkPut(
        [...changed.sections].map((key) => state.sections.get(key)!),
      );
      return op;
    },
  );
}

/**
 * Make the view again: the server rows, then each pending op in outbox
 * order. A rejected or merged op is not in the outbox, thus its change goes.
 */
export async function rebuildView(db: ClientDb): Promise<void> {
  await db.transaction(
    "rw",
    [
      db.serverLists,
      db.serverItems,
      db.serverSections,
      db.lists,
      db.items,
      db.sections,
      db.outbox,
      db.meta,
    ],
    async () => {
      const state: LocalState = {
        lists: new Map((await db.serverLists.toArray()).map((l) => [l.id, l])),
        items: new Map((await db.serverItems.toArray()).map((i) => [i.id, i])),
        sections: new Map(
          (await db.serverSections.toArray()).map((s) => [s.key, s]),
        ),
      };
      const userId = (await getMeta(db, "userId")) ?? "";
      for (const entry of await db.outbox.orderBy("seq").toArray()) {
        applyLocal(state, entry.op, entry.userId || userId);
      }
      // Write only the rows that changed. A full rewrite at each sync makes
      // large transactions that block the writes of the user.
      await writeChanged(db.lists, state.lists, (r) => r.id);
      await writeChanged(db.items, state.items, (r) => r.id, withNameKey);
      await writeChanged(db.sections, state.sections, (r) => r.key);
      await db.meta.delete("viewStale");
    },
  );
}

/**
 * True if two values are the same. An array (the hints of a section) is
 * the same if its items are the same (#182): each read gives a new array.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  return a === b;
}

/** True if two flat records have the same keys and values. */
function sameRecord(a: object, b: object): boolean {
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const key of keys) if (!sameValue(ra[key], rb[key])) return false;
  return true;
}

/**
 * Write the rows of `next` that are not the same in `table`, and delete the
 * rows that `next` does not have. `toRow` adds the fields of the view only.
 */
async function writeChanged<T extends object, K extends keyof T, R extends T>(
  table: EntityTable<T, K>,
  next: Map<string, R>,
  keyOf: (row: T) => string,
  toRow: (row: R) => T = (row) => row,
) {
  const current = await table.toArray();
  const gone = current.filter((row) => !next.has(keyOf(row))).map(keyOf);
  const before = new Map(current.map((row) => [keyOf(row), row]));
  const changed = [...next.values()].map(toRow).filter((row) => {
    const old = before.get(keyOf(row));
    return !old || !sameRecord(old, row);
  });
  if (gone.length > 0) await table.bulkDelete(gone as never);
  if (changed.length > 0) await table.bulkPut(changed);
}

/**
 * Write one pull page to the server layer. Then call rebuildView().
 *
 * A reset page does not clear the server layer: a failed page 2 then
 * deletes nothing (#115). The `resetting` marker keeps the IDs of the rows
 * that the pages gave. After the last page, the rows with no ID there go.
 */
export async function savePullPage(
  db: ClientDb,
  page: PullResponse,
): Promise<void> {
  await db.transaction(
    "rw",
    [db.serverLists, db.serverItems, db.serverSections, db.users, db.meta],
    async () => {
      // An old server sends no `now`.
      if (typeof page.now === "number") await saveClockOffset(db, page.now);
      const marker: MetaValues["resetting"] | undefined = page.reset
        ? { lists: [], items: [] }
        : await getMeta(db, "resetting");
      if (
        page.reset ||
        page.lists.length > 0 ||
        page.items.length > 0 ||
        page.sections
      ) {
        await setMeta(db, "viewStale", true);
      }
      // Write only what changed (#183). A pull with no changes then starts
      // no live query.
      if (page.lists.length > 0) await db.serverLists.bulkPut(page.lists);
      if (page.items.length > 0) await db.serverItems.bulkPut(page.items);
      await saveUsers(db, page.users);
      // All the sections, when they changed: they replace the old ones.
      if (page.sections) {
        await db.serverSections.clear();
        await db.serverSections.bulkPut(page.sections);
        if (page.sectionsTag)
          await setMetaIfChanged(db, "sectionsTag", page.sectionsTag);
      }
      if (marker) {
        marker.lists.push(...page.lists.map((l) => l.id));
        marker.items.push(...page.items.map((i) => i.id));
        if (page.hasMore) {
          await setMeta(db, "resetting", marker);
        } else {
          await deleteUnmarked(db.serverLists, marker.lists);
          await deleteUnmarked(db.serverItems, marker.items);
          await db.meta.delete("resetting");
        }
      }
      if (page.hlc) {
        // The next local op must sort after each change that this device
        // saw. The server already limits the drift, thus there is no limit.
        const { clock } = await loadClock(db);
        clock.receive(page.hlc, Number.POSITIVE_INFINITY);
        await setMetaIfChanged(db, "hlc", clock.last);
      }
      await setMetaIfChanged(db, "cursor", page.cursor);
      // An old server sends no purgedSeq.
      if (typeof page.purgedSeq === "number") {
        await setMetaIfChanged(db, "purgedSeq", page.purgedSeq);
      }
      // An old server sends no `summaries`: it makes no skeleton (#143).
      await setMetaIfChanged(db, "summaries", page.summaries === true);
      // An old server sends no `preferences` (#241): keep the last ones.
      if (page.preferences) {
        const old = await getMeta(db, "preferences");
        if (!old || !sameRecord(old, page.preferences)) {
          await setMeta(db, "preferences", page.preferences);
        }
      }
    },
  );
}

/** Write the users that are new or not the same. */
async function saveUsers(db: ClientDb, users: PullResponse["users"]) {
  if (users.length === 0) return;
  const stored = await db.users.bulkGet(users.map((u) => u.id));
  const changed = users.filter((u, i) => {
    const old = stored[i];
    return !old || !sameRecord(old, u);
  });
  if (changed.length > 0) await db.users.bulkPut(changed);
}

/** Delete the rows whose ID is not in `keep`. */
async function deleteUnmarked<T extends { id: string }>(
  table: EntityTable<T, "id">,
  keep: string[],
) {
  const marked = new Set(keep);
  const ids = (await table.toCollection().primaryKeys()) as string[];
  const gone = ids.filter((id) => !marked.has(id));
  if (gone.length > 0) await table.bulkDelete(gone as never);
}

/** The meta values of the device. A reset and a sign-out keep only them. */
const DEVICE_META: ReadonlySet<keyof MetaValues> = new Set<keyof MetaValues>([
  "clientId",
  "hlc",
  "clockOffset",
]);

/**
 * Delete the lists, items, users, the outbox, and each meta value of the
 * user. Keep the outbox entries where `keep` is true: the ops that the new
 * user made before the user check (#115). Call it in a transaction.
 */
async function clearData(db: ClientDb, keep: (entry: OutboxEntry) => boolean) {
  // The device keeps its client ID, its clock, and its offset.
  for (const table of db.tables) {
    if (table.name !== "meta" && table.name !== "outbox") await table.clear();
  }
  await db.outbox.filter((e) => !keep(e)).delete();
  const keys = await db.meta.toCollection().primaryKeys();
  await db.meta.bulkDelete(keys.filter((key) => !DEVICE_META.has(key)));
}

/**
 * True if the device has data that is not for `userId`: a row, an op of a
 * different user, or a meta value of a user (for example the cursor).
 */
async function hasOtherData(db: ClientDb, userId: string): Promise<boolean> {
  for (const table of db.tables) {
    if (table.name === "meta" || table.name === "outbox") continue;
    if ((await table.count()) > 0) return true;
  }
  const others = await db.outbox
    .filter((e) => !!e.userId && e.userId !== userId)
    .count();
  if (others > 0) return true;
  const keys = await db.meta.toCollection().primaryKeys();
  return keys.some((key) => !DEVICE_META.has(key));
}

/**
 * A different user signed in on this browser. Delete the local data, so that
 * the ops of the first user do not go to the server as the second user. The
 * ops that the page of the new user made stay, on an empty view.
 *
 * With no stored user (a first sign-in, or after a sign-out), it deletes
 * the data too if there is some (#181): a sync run or another tab can write
 * rows after the sign-out. It then keeps the ops with no user: the page of
 * the new user made them, because a sign-out deletes the outbox.
 */
export async function resetForUser(db: ClientDb, userId: string) {
  await db.transaction("rw", db.tables, async () => {
    const current = await getMeta(db, "userId");
    if (current === userId) return;
    const clear = current !== undefined || (await hasOtherData(db, userId));
    if (clear) {
      await clearData(
        db,
        (e) => e.userId === userId || (current === undefined && !e.userId),
      );
    }
    await setMeta(db, "userId", userId);
    if (clear && (await db.outbox.count()) > 0) await rebuildView(db);
  });
}

/**
 * Sign-out (#103): delete the local data, the user, and each meta value of
 * the user. The device keeps its client ID and its clock.
 */
export async function clearForSignOut(db: ClientDb) {
  await db.transaction("rw", db.tables, async () => {
    await clearData(db, () => false);
  });
}

/** The ops that the server does not have yet: the entries with no ack. */
export function pendingCount(db: ClientDb): Promise<number> {
  return db.outbox.filter((e) => !e.acked).count();
}
