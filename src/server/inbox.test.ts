import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { inboxEntries } from "@/db/schema";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { bus } from "./bus";
import { lastReadId, markInboxRead, readInbox } from "./inbox";

let db: Db;

beforeEach(() => {
  db = createTestDb();
});
afterEach(() => db.$client.close());

/** Add an entry for the reader. It gives the ID. */
function add(userId: string, options: { muted?: boolean } = {}): number {
  return db
    .insert(inboxEntries)
    .values({
      userId,
      actorId: userId === ALEX.id ? SAM.id : ALEX.id,
      via: "app",
      title: "Groceries",
      body: "Someone added milk.",
      url: "/",
      listIds: ["l1"],
      muted: options.muted ?? false,
      createdAt: new Date(1_764_000_000_000),
    })
    .returning({ id: inboxEntries.id })
    .get().id;
}

describe("readInbox", () => {
  it("gives the entries of the reader only, the newest first", () => {
    const a = add(ALEX.id);
    add(SAM.id);
    const b = add(ALEX.id);
    const inbox = readInbox(ALEX.id, {}, db);
    expect(inbox.entries.map((e) => e.id)).toEqual([b, a]);
    expect(inbox.entries[0]).toEqual({
      id: b,
      actorId: SAM.id,
      agent: null,
      self: false,
      title: "Groceries",
      body: "Someone added milk.",
      url: "/",
      muted: false,
      read: false,
      createdAt: 1_764_000_000_000,
    });
    expect(inbox.unread).toBe(2);
    expect(inbox.hasMore).toBe(false);
  });

  it("marks an entry of the reader through MCP as self (#222)", () => {
    db.insert(inboxEntries)
      .values({
        userId: ALEX.id,
        actorId: ALEX.id,
        via: "mcp",
        agent: "claude",
        title: "Groceries",
        body: "Claude added milk for you.",
        url: "/",
        listIds: ["l1"],
        muted: false,
        createdAt: new Date(1_764_000_000_000),
      })
      .run();
    expect(readInbox(ALEX.id, {}, db).entries[0]).toMatchObject({
      agent: "claude",
      self: true,
    });
  });

  it("gives pages with before and limit", () => {
    const ids = [add(ALEX.id), add(ALEX.id), add(ALEX.id)];
    const first = readInbox(ALEX.id, { limit: 2 }, db);
    expect(first.entries.map((e) => e.id)).toEqual([ids[2], ids[1]]);
    expect(first.hasMore).toBe(true);
    const next = readInbox(ALEX.id, { limit: 2, before: ids[1] }, db);
    expect(next.entries.map((e) => e.id)).toEqual([ids[0]]);
    expect(next.hasMore).toBe(false);
  });

  it("does not count a muted entry as unread", () => {
    add(ALEX.id, { muted: true });
    add(ALEX.id);
    expect(readInbox(ALEX.id, {}, db).unread).toBe(1);
  });
});

describe("markInboxRead", () => {
  it("marks the entries up to the ID as read, and tells the devices", () => {
    const a = add(ALEX.id);
    const b = add(ALEX.id);
    const seen: string[] = [];
    const listener = ({ userId }: { userId: string }) => seen.push(userId);
    bus.on("inbox", listener);
    try {
      expect(markInboxRead(ALEX.id, a, db)).toBe(true);
    } finally {
      bus.off("inbox", listener);
    }
    expect(seen).toEqual([ALEX.id]);
    const inbox = readInbox(ALEX.id, {}, db);
    expect(inbox.entries.map((e) => [e.id, e.read])).toEqual([
      [b, false],
      [a, true],
    ]);
    expect(inbox.unread).toBe(1);
  });

  it("only goes up", () => {
    const a = add(ALEX.id);
    const b = add(ALEX.id);
    markInboxRead(ALEX.id, b, db);
    expect(markInboxRead(ALEX.id, a, db)).toBe(false);
    expect(lastReadId(ALEX.id, db)).toBe(b);
  });

  it("stops at the last entry of the user", () => {
    const a = add(ALEX.id);
    const other = add(SAM.id);
    markInboxRead(ALEX.id, other + 100, db);
    expect(lastReadId(ALEX.id, db)).toBe(a);
    // A later entry of Alex is still unread.
    add(ALEX.id);
    expect(readInbox(ALEX.id, {}, db).unread).toBe(1);
  });

  it("does nothing with no entries", () => {
    expect(markInboxRead(ALEX.id, 5, db)).toBe(false);
    expect(lastReadId(ALEX.id, db)).toBe(0);
  });
});
