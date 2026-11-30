// The inbox of the bell in the header (#214). The notifier writes the
// entries; this module reads them and keeps the read marker of each user.
// See "Inbox" in docs/PLAN.md.
import "server-only";
import { and, count, desc, eq, gt, lt, max, sql } from "drizzle-orm";
import { getDb, type Db } from "@/db/client";
import { inboxEntries, inboxReads } from "@/db/schema";
import type { InboxEntry, InboxResponse } from "@/shared/inbox";
import { bus } from "./bus";

export const INBOX_LIMIT = 30;
export const INBOX_MAX_LIMIT = 100;

/** The ID of the last entry that the user read, or 0. */
export function lastReadId(userId: string, db: Db = getDb()): number {
  return (
    db
      .select({ id: inboxReads.lastReadId })
      .from(inboxReads)
      .where(eq(inboxReads.userId, userId))
      .get()?.id ?? 0
  );
}

/**
 * The entries of the user, the newest first, with the unread count. A
 * muted entry does not count as unread.
 */
export function readInbox(
  userId: string,
  options: { before?: number; limit?: number } = {},
  db: Db = getDb(),
): InboxResponse {
  const limit = options.limit ?? INBOX_LIMIT;
  const lastRead = lastReadId(userId, db);
  const rows = db
    .select()
    .from(inboxEntries)
    .where(
      and(
        eq(inboxEntries.userId, userId),
        options.before === undefined
          ? undefined
          : lt(inboxEntries.id, options.before),
      ),
    )
    .orderBy(desc(inboxEntries.id))
    .limit(limit + 1)
    .all();
  const unread =
    db
      .select({ n: count() })
      .from(inboxEntries)
      .where(
        and(
          eq(inboxEntries.userId, userId),
          gt(inboxEntries.id, lastRead),
          eq(inboxEntries.muted, false),
        ),
      )
      .get()?.n ?? 0;
  const entries: InboxEntry[] = rows.slice(0, limit).map((row) => ({
    id: row.id,
    actorId: row.actorId,
    agent: row.agent,
    self: row.actorId === userId,
    title: row.title,
    body: row.body,
    url: row.url,
    muted: row.muted,
    read: row.id <= lastRead,
    createdAt: row.createdAt.getTime(),
  }));
  return { entries, unread, hasMore: rows.length > limit };
}

/**
 * Mark the entries up to `lastId` as read, on each device of the user. The
 * marker only goes up, and stops at the last entry of the user. It gives
 * true if the marker changed.
 */
export function markInboxRead(
  userId: string,
  lastId: number,
  db: Db = getDb(),
): boolean {
  const newest =
    db
      .select({ id: max(inboxEntries.id) })
      .from(inboxEntries)
      .where(eq(inboxEntries.userId, userId))
      .get()?.id ?? 0;
  const id = Math.min(lastId, newest);
  if (id <= 0) return false;
  const changed = db
    .insert(inboxReads)
    .values({ userId, lastReadId: id })
    .onConflictDoUpdate({
      target: inboxReads.userId,
      set: {
        lastReadId: sql`max(${inboxReads.lastReadId}, excluded.last_read_id)`,
      },
      setWhere: lt(inboxReads.lastReadId, id),
    })
    .run().changes;
  if (changed > 0) bus.emit("inbox", { userId });
  return changed > 0;
}
