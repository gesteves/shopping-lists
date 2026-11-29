// The server clock after a restart (#180): it starts from the largest
// clock in the database, thus a server write wins over each stored clock.
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { admins, items, lists, storeSections as sections } from "@/db/schema";
import { HlcClock, serialize } from "@/shared/hlc";
import { opSchema, type OpInput } from "@/shared/ops";
import { SAM, createTestDb } from "@/test/db";
import {
  SERVER_NODE,
  getServerClock,
  maxStoredClock,
  startServerClock,
} from "./clock";
import { applyOps } from "./ops";

const LIST = "11111111-1111-4111-8111-111111111111";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
const NODE = "6f6f6f6f-0000-4000-8000-000000000000";
const KEY = Symbol.for("shopping-lists.clock");
const store = globalThis as Record<symbol, unknown>;

let db: Db;
let now: number;
let counter = 0;

/** A new process: the clock in memory is gone. */
function restart() {
  delete store[KEY];
}

beforeEach(() => {
  db = createTestDb();
  // Only an admin edits the sections (#201).
  db.insert(admins).values({ userId: SAM.id }).run();
  now = Date.now();
  restart();
});
afterEach(() => {
  db.$client.close();
  restart();
});

/** An op from a device whose clock is `ahead` ms after the server. */
function act(request: Omit<OpInput, "opId" | "clientId" | "hlc">, ahead = 0) {
  counter++;
  const op = opSchema.parse({
    opId: crypto.randomUUID(),
    clientId: NODE,
    hlc: serialize({ wall: now + ahead, counter, node: NODE }),
    ...request,
  });
  return applyOps(SAM, "app", [op], {
    db,
    clock: new HlcClock(SERVER_NODE, undefined, () => now),
    now: () => now,
  });
}

/** Each field clock in the database. */
function storedClocks(): string[] {
  return [
    ...db.select({ c: lists.clocks }).from(lists).all(),
    ...db.select({ c: items.clocks }).from(items).all(),
    ...db.select({ c: sections.clocks }).from(sections).all(),
  ].flatMap((row) => Object.values(row.c).filter((v) => !!v) as string[]);
}

describe("maxStoredClock", () => {
  it("is null for a database with no clocks", () => {
    db.update(sections).set({ clocks: {} }).run();
    expect(maxStoredClock(db)).toBeNull();
  });

  it("is the largest clock of the lists, the items, and the sections", () => {
    act({ type: "createList", args: { listId: LIST, name: "A" } } as never);
    act(
      {
        type: "addItem",
        args: { itemId: ITEM, listId: LIST, name: "Milk" },
      } as never,
      60_000,
    );
    act(
      {
        type: "updateSection",
        args: { key: "deli", fields: { hints: ["Olives"] } },
      } as never,
      120_000,
    );
    const all = storedClocks().sort();
    expect(maxStoredClock(db)).toBe(all.at(-1));
    expect(all.at(-1)).toContain(String(now + 120_000));
  });
});

describe("the server clock after a restart (#180)", () => {
  it("gives a write that is newer than each stored clock", () => {
    // A device clock 4 minutes ahead: in the drift limit, thus stored.
    act(
      { type: "createList", args: { listId: LIST, name: "Old" } } as never,
      4 * 60_000,
    );
    act(
      {
        type: "addItem",
        args: { itemId: ITEM, listId: LIST, name: "Milk" },
      } as never,
      4 * 60_000,
    );

    restart();
    startServerClock(db);
    const hlc = getServerClock().now();
    for (const clock of storedClocks()) expect(hlc > clock).toBe(true);
  });

  it("lets a server write (MCP) win the merge", () => {
    act(
      { type: "createList", args: { listId: LIST, name: "Old" } } as never,
      4 * 60_000,
    );
    restart();
    startServerClock(db);

    const clock = getServerClock();
    const op = opSchema.parse({
      opId: crypto.randomUUID(),
      clientId: SERVER_NODE,
      hlc: clock.now(),
      type: "renameList",
      args: { listId: LIST, name: "New" },
    });
    const { results } = applyOps(SAM, "mcp", [op], { db, clock });
    expect(results[0]).toMatchObject({ status: "applied", changed: true });
    expect(db.select().from(lists).where(eq(lists.id, LIST)).get()!.name).toBe(
      "New",
    );
  });

  it("keeps the clock that is in memory, and moves it forward", () => {
    const before = getServerClock();
    act(
      { type: "createList", args: { listId: LIST, name: "Old" } } as never,
      4 * 60_000,
    );
    expect(startServerClock(db)).toBe(before);
    expect(before.now() > maxStoredClock(db)!).toBe(true);
  });
});
