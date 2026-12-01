// The read module. The sync pull (#6) and the MCP tools (#19) read through
// it. Writes go through applyOps (src/server/ops.ts).
import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { getDb, type Reader } from "@/db/client";
import {
  activity,
  admins,
  items,
  lists,
  profiles,
  serverSeq,
  users,
} from "@/db/schema";
import { DAY_MS } from "@/shared/expiry";
import { sortItems } from "@/shared/item-order";
import type { ItemRecord, ListRecord, UserRecord } from "@/shared/sync";
import { displayName } from "./profiles";
import { PURGE_AFTER_DAYS } from "./purge";

type ListRow = typeof lists.$inferSelect;
type ItemRow = typeof items.$inferSelect;

const ms = (d: Date | null) => (d ? d.getTime() : null);

export function toListRecord(row: ListRow): ListRecord {
  return {
    id: row.id,
    name: row.name,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.getTime(),
    updatedVia: row.updatedVia,
    deletedAt: ms(row.deletedAt),
    summary: row.summary,
    summaryKey: row.summaryKey,
    private: row.private,
    seq: row.seq,
  };
}

/**
 * The SQL condition for the lists that the user can see (#154): the shared
 * lists, and the private lists of the user.
 */
export function visibleTo(userId: string) {
  return or(eq(lists.private, false), eq(lists.createdBy, userId));
}

/**
 * The IDs of the private lists of other users (#154), tombstones included.
 * Presence leaves them out.
 */
export function readHiddenListIds(
  userId: string,
  db: Reader = getDb(),
): Set<string> {
  return new Set(
    db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.private, true), ne(lists.createdBy, userId)))
      .all()
      .map((r) => r.id),
  );
}

export function toItemRecord(row: ItemRow): ItemRecord {
  return {
    id: row.id,
    listId: row.listId,
    name: row.name,
    quantity: row.quantity,
    notes: row.notes,
    url: row.url,
    checked: row.checked,
    checkedAt: ms(row.checkedAt),
    outOfStockAt: ms(row.outOfStockAt),
    section: row.section,
    sectionAuto: row.sectionAuto,
    createdBy: row.createdBy,
    createdAt: row.createdAt.getTime(),
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.getTime(),
    updatedVia: row.updatedVia,
    updatedAgent: row.updatedAgent,
    deletedAt: ms(row.deletedAt),
    seq: row.seq,
  };
}

/**
 * An item for the MCP tools: the sync record and the time of the last
 * uncheck (#150). The clients do not get `uncheckedAt`.
 */
export type ServerItemRecord = ItemRecord & { uncheckedAt: number | null };

function toServerItemRecord(row: ItemRow): ServerItemRecord {
  return { ...toItemRecord(row), uncheckedAt: ms(row.uncheckedAt) };
}

/**
 * All users, without their emails. `name` is the display name (#212).
 * `admin` is true for an admin (#200).
 */
export function readUsers(db: Reader = getDb()): UserRecord[] {
  return readPeople(db).map(({ id, name, image, admin }) => ({
    id,
    name,
    image,
    admin,
  }));
}

/** A user for the server: also the Google name (#212). */
export type PersonRecord = UserRecord & { googleName: string };

/** All users, with the Google name. Only the server gets the Google name. */
export function readPeople(db: Reader = getDb()): PersonRecord[] {
  return db
    .select({
      id: users.id,
      name: displayName,
      googleName: users.name,
      image: users.image,
      admin: sql<boolean>`${admins.userId} IS NOT NULL`.mapWith(Boolean),
    })
    .from(users)
    .leftJoin(admins, eq(admins.userId, users.id))
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .orderBy(asc(users.createdAt), asc(users.id))
    .all();
}

/** The last seq, and the largest seq that a purge deleted. */
export function readSeqState(db: Reader = getDb()): {
  seq: number;
  purgedSeq: number;
} {
  const row = db
    .select({ seq: serverSeq.value, purgedSeq: serverSeq.purgedSeq })
    .from(serverSeq)
    .where(eq(serverSeq.id, 1))
    .get();
  return row ?? { seq: 0, purgedSeq: 0 };
}

export interface Changes {
  lists: ListRecord[];
  items: ItemRecord[];
  /** The largest field clock in the rows, or null. */
  hlc: string | null;
  /** The seq of the last row, or null if there are no rows. */
  lastSeq: number | null;
  hasMore: boolean;
}

/**
 * The lists and items with a seq after `since` that the user can see,
 * tombstones included, in seq order. At most `limit` rows. Lists and items
 * share one seq counter, thus a page ends between two rows and never in one
 * seq.
 *
 * The SQL filters the private lists of other users and their items (#154).
 * A filter after `limit` can give an empty page with `hasMore`.
 */
export function readChanges(
  since: number,
  limit: number,
  userId: string,
  db: Reader = getDb(),
): Changes {
  const listRows = db
    .select()
    .from(lists)
    .where(and(gt(lists.seq, since), visibleTo(userId)))
    .orderBy(asc(lists.seq))
    .limit(limit + 1)
    .all();
  const itemRows = db
    .select({ item: items })
    .from(items)
    .innerJoin(lists, eq(lists.id, items.listId))
    .where(and(gt(items.seq, since), visibleTo(userId)))
    .orderBy(asc(items.seq))
    .limit(limit + 1)
    .all()
    .map((r) => r.item);

  const rows = [
    ...listRows.map((row) => ({ kind: "list" as const, row })),
    ...itemRows.map((row) => ({ kind: "item" as const, row })),
  ].sort((a, b) => a.row.seq - b.row.seq);
  const page = rows.slice(0, limit);

  let hlc: string | null = null;
  const out: Changes = {
    lists: [],
    items: [],
    hlc: null,
    lastSeq: page.at(-1)?.row.seq ?? null,
    hasMore: rows.length > limit,
  };
  for (const entry of page) {
    for (const clock of Object.values(entry.row.clocks)) {
      if (clock && (hlc === null || clock > hlc)) hlc = clock;
    }
    if (entry.kind === "list") out.lists.push(toListRecord(entry.row));
    else out.items.push(toItemRecord(entry.row));
  }
  out.hlc = hlc;
  return out;
}

// Reads for the MCP tools (#19). They return live rows only: no tombstones.
// The order is the order of the app (src/client/queries.ts).

/**
 * The lists that are not deleted and that the user can see, by name, with
 * their item counts.
 */
export function readLiveLists(userId: string, db: Reader = getDb()) {
  const rows = db
    .select({
      list: lists,
      itemCount: sql<number>`count(${items.id})`,
      uncheckedCount: sql<number>`coalesce(sum(case when ${items.checked} = 0 then 1 else 0 end), 0)`,
    })
    .from(lists)
    .leftJoin(items, and(eq(items.listId, lists.id), isNull(items.deletedAt)))
    .where(and(isNull(lists.deletedAt), visibleTo(userId)))
    .groupBy(lists.id)
    .orderBy(sql`${lists.name} collate nocase`, asc(lists.createdAt))
    .all();
  return rows.map((r) => ({
    list: toListRecord(r.list),
    itemCount: Number(r.itemCount),
    uncheckedCount: Number(r.uncheckedCount),
  }));
}

/**
 * The unchecked live items of the lists, by list ID, with the fields of a
 * list summary (#204): the name and the quantity.
 */
export function readUncheckedByList(
  listIds: readonly string[],
  db: Reader = getDb(),
): Map<string, { name: string; quantity: number }[]> {
  const byList = new Map<string, { name: string; quantity: number }[]>();
  if (listIds.length === 0) return byList;
  const rows = db
    .select({
      listId: items.listId,
      name: items.name,
      quantity: items.quantity,
    })
    .from(items)
    .where(
      and(
        inArray(items.listId, [...listIds]),
        isNull(items.deletedAt),
        eq(items.checked, false),
      ),
    )
    .all();
  for (const { listId, ...item } of rows) {
    const list = byList.get(listId);
    if (list) list.push(item);
    else byList.set(listId, [item]);
  }
  return byList;
}

/**
 * The lists of readLiveLists, in the same order, with no item counts: for a
 * lookup by name.
 */
export function readLiveListRecords(userId: string, db: Reader = getDb()) {
  return db
    .select()
    .from(lists)
    .where(and(isNull(lists.deletedAt), visibleTo(userId)))
    .orderBy(sql`${lists.name} collate nocase`, asc(lists.createdAt))
    .all()
    .map(toListRecord);
}

/**
 * A list by ID that the user can see, tombstone included, or undefined. A
 * private list of another user is undefined (#154).
 */
export function readListById(id: string, userId: string, db: Reader = getDb()) {
  const row = db
    .select()
    .from(lists)
    .where(and(eq(lists.id, id), visibleTo(userId)))
    .get();
  return row && toListRecord(row);
}

/**
 * The last seq of a list and of its items, deleted items too (#204). It
 * changes with each change of the list or its items: the list view in
 * Claude polls it.
 */
export function readListSeq(
  list: { id: string; seq: number },
  db: Reader = getDb(),
) {
  const row = db
    .select({ seq: sql<number | null>`max(${items.seq})` })
    .from(items)
    .where(eq(items.listId, list.id))
    .get();
  return Math.max(list.seq, Number(row?.seq ?? 0));
}

/**
 * The live items of a list: unchecked first, by name, then the last checked
 * first (`sortItems`, #226).
 */
export function readListItems(listId: string, db: Reader = getDb()) {
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.listId, listId), isNull(items.deletedAt)))
    .all()
    .map(toServerItemRecord);
  return sortItems(rows);
}

/**
 * The deleted items of a list that the purge did not remove yet (#162): the
 * last delete first. Expired items (#112) are deleted items too.
 */
export function readDeletedItems(listId: string, db: Reader = getDb()) {
  return db
    .select()
    .from(items)
    .where(and(eq(items.listId, listId), isNotNull(items.deletedAt)))
    .orderBy(
      sql`${items.tombstonedAt} desc nulls last`,
      desc(items.deletedAt),
      asc(items.id),
    )
    .all()
    .map(toServerItemRecord);
}

/**
 * The deleted lists that the user can see and that the purge did not
 * remove yet (#162): the last delete first. Not a list deleted more than
 * PURGE_AFTER_DAYS ago (#179): the purge can make its items tombstones at
 * each time after that, thus a restore can give an empty list.
 */
export function readDeletedLists(
  userId: string,
  db: Reader = getDb(),
  now = Date.now(),
) {
  const cutoff = new Date(now - PURGE_AFTER_DAYS * DAY_MS);
  return db
    .select()
    .from(lists)
    .where(
      and(
        isNotNull(lists.deletedAt),
        // The purge keeps a list with no tombstone time.
        or(isNull(lists.tombstonedAt), gte(lists.tombstonedAt, cutoff)),
        visibleTo(userId),
      ),
    )
    .orderBy(
      sql`${lists.tombstonedAt} desc nulls last`,
      desc(lists.deletedAt),
      asc(lists.id),
    )
    .all()
    .map(toListRecord);
}

/**
 * The live items on live lists that the user can see, whose name contains
 * `key` (a nameKey of the query), with their list. At most `limit` rows.
 */
export function searchLiveItems(
  key: string,
  limit: number,
  userId: string,
  db: Reader = getDb(),
) {
  const pattern = `%${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return db
    .select({ item: items, listName: lists.name })
    .from(items)
    .innerJoin(lists, eq(lists.id, items.listId))
    .where(
      and(
        isNull(items.deletedAt),
        isNull(lists.deletedAt),
        visibleTo(userId),
        like(items.nameKey, sql`${pattern} escape '\\'`),
      ),
    )
    .orderBy(
      asc(items.checked),
      sql`${lists.name} collate nocase`,
      asc(items.nameKey),
    )
    .limit(limit)
    .all()
    .map((r) => ({ item: toServerItemRecord(r.item), listName: r.listName }));
}

/**
 * The number of live items in each section (by key), on the live lists
 * that the user can see. For list_sections.
 */
export function readSectionItemCounts(
  userId: string,
  db: Reader = getDb(),
): Map<string, number> {
  const rows = db
    .select({ section: items.section, n: sql<number>`count(*)` })
    .from(items)
    .innerJoin(lists, eq(lists.id, items.listId))
    .where(
      and(
        isNull(items.deletedAt),
        isNull(lists.deletedAt),
        isNotNull(items.section),
        visibleTo(userId),
      ),
    )
    .groupBy(items.section)
    .all();
  return new Map(rows.map((r) => [r.section!, Number(r.n)]));
}

/**
 * The lists that one request to add items asked about (#224): the lists
 * with an activity row of the op. The op skips the lists in the cooldown.
 */
export function readAskedLists(opId: string, db: Reader = getDb()): string[] {
  return db
    .select({ listId: activity.listId })
    .from(activity)
    .where(and(eq(activity.opId, opId), eq(activity.type, "askToAdd")))
    .all()
    .map((r) => r.listId);
}

/**
 * The state of the last request of the user about each list since `since`
 * (#228): "pending" if a request did not go out, else "sent". A list with
 * no request is not in the map.
 */
export function readAskStates(
  userId: string,
  listIds: string[],
  since: Date,
  db: Reader = getDb(),
): Map<string, "pending" | "sent"> {
  const states = new Map<string, "pending" | "sent">();
  if (listIds.length === 0) return states;
  const rows = db
    .select({ listId: activity.listId, notifiedAt: activity.notifiedAt })
    .from(activity)
    .where(
      and(
        eq(activity.type, "askToAdd"),
        eq(activity.actorId, userId),
        inArray(activity.listId, listIds),
        gt(activity.at, since),
      ),
    )
    .all();
  for (const row of rows) {
    if (states.get(row.listId) === "pending") continue;
    states.set(row.listId, row.notifiedAt === null ? "pending" : "sent");
  }
  return states;
}
