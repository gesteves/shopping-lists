import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { HlcClock, serialize } from "@/shared/hlc";
import { opSchema, type OpInput } from "@/shared/ops";
import { SAM, createTestDb } from "@/test/db";
import {
  historyAction,
  historyItemNames,
  historyListName,
  historyListNames,
  historyQuery,
  readHistory,
} from "./history";
import { applyOps } from "./ops";

const LIST = "11111111-1111-4111-8111-111111111111";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NODE = "6f6f6f6f-0000-4000-8000-000000000000";
const NOW = 1_764_000_000_000;

let db: Db;
let wall = NOW - 60_000;
beforeEach(() => {
  db = createTestDb();
});
afterEach(() => db.$client.close());

function act(request: Omit<OpInput, "opId" | "clientId" | "hlc">) {
  wall += 1_000;
  const op = opSchema.parse({
    opId: crypto.randomUUID(),
    clientId: NODE,
    hlc: serialize({ wall, counter: 0, node: NODE }),
    ...request,
  });
  applyOps(SAM, "app", [op], {
    db,
    clock: new HlcClock("server", undefined, () => NOW),
    now: () => NOW,
  });
}

const actions = (rows: ReturnType<typeof readHistory>) =>
  rows.map((r) => historyAction(r.type, r.snapshot));

describe("readHistory (#152)", () => {
  beforeEach(() => {
    act({
      type: "createList",
      args: { listId: LIST, name: "JojaMart" },
    } as never);
    act({
      type: "addItem",
      args: { itemId: ITEM, listId: LIST, name: "Milk" },
    } as never);
    act({ type: "check", args: { itemId: ITEM } } as never);
    // The name is on the list and checked: the add only unchecks it.
    act({
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "milk" },
    } as never);
  });

  it("calls an add of a checked name an uncheck", () => {
    expect(actions(readHistory({ userId: SAM.id, limit: 10 }, db))).toEqual([
      "unchecked",
      "checked",
      "added",
      "list_created",
    ]);
  });

  it("filters added and unchecked apart", () => {
    expect(
      actions(
        readHistory({ userId: SAM.id, actions: ["added"], limit: 10 }, db),
      ),
    ).toEqual(["added"]);
    expect(
      actions(
        readHistory({ userId: SAM.id, actions: ["unchecked"], limit: 10 }, db),
      ),
    ).toEqual(["unchecked"]);
    expect(
      actions(
        readHistory(
          { userId: SAM.id, actions: ["added", "unchecked"], limit: 10 },
          db,
        ),
      ),
    ).toEqual(["unchecked", "added"]);
  });

  it("orders by the op time, not by the time the server got it", () => {
    // All rows came at NOW. The op times are one second apart.
    const rows = readHistory({ userId: SAM.id, limit: 10 }, db);
    const times = rows.map((r) => r.opAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set(rows.map((r) => r.at.getTime()))).toEqual(new Set([NOW]));
  });
});

describe("the history of one list (#183)", () => {
  const OTHER = "22222222-2222-4222-8222-222222222222";

  beforeEach(() => {
    act({
      type: "createList",
      args: { listId: LIST, name: "JojaMart" },
    } as never);
    act({
      type: "createList",
      args: { listId: OTHER, name: "Oasis" },
    } as never);
    act({
      type: "addItem",
      args: { itemId: ITEM, listId: LIST, name: "Milk" },
    } as never);
    act({
      type: "addItem",
      args: { itemId: ITEM_2, listId: OTHER, name: "Eggs" },
    } as never);
    act({
      type: "moveItem",
      args: { itemId: ITEM, toListId: OTHER },
    } as never);
  });

  it("has the rows of the list and the moves out of it", () => {
    const rows = readHistory({ userId: SAM.id, listId: LIST, limit: 10 }, db);
    expect(actions(rows)).toEqual(["moved", "added", "list_created"]);
    expect(rows[0]).toMatchObject({ listId: OTHER, fromListId: LIST });
    expect(
      actions(readHistory({ userId: SAM.id, listId: OTHER, limit: 10 }, db)),
    ).toEqual(["moved", "added", "list_created"]);
    // The limit and the cursor apply to all the rows of the list.
    const [first] = readHistory({ userId: SAM.id, listId: LIST, limit: 1 }, db);
    expect(actions([first])).toEqual(["moved"]);
    const next = readHistory(
      {
        userId: SAM.id,
        listId: LIST,
        limit: 10,
        before: { opAt: first.opAt.getTime(), id: first.id },
      },
      db,
    );
    expect(actions(next)).toEqual(["added", "list_created"]);
  });

  it("uses an index for each part of the list filter", () => {
    const query = historyQuery(
      {
        userId: SAM.id,
        listId: LIST,
        since: NOW - 60_000,
        before: { opAt: NOW, id: 100 },
        limit: 10,
      },
      db,
    ).toSQL();
    const plan = (
      db.$client
        .prepare(`EXPLAIN QUERY PLAN ${query.sql}`)
        .all(...query.params) as { detail: string }[]
    ).map((row) => row.detail);
    expect(plan).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^SEARCH activity USING INDEX activity_list_id_op_at_idx \(list_id=\?/,
        ),
        expect.stringMatching(
          /^SEARCH activity USING INDEX activity_from_list_id_op_at_idx \(from_list_id=\?/,
        ),
      ]),
    );
    expect(plan.some((row) => row.startsWith("SCAN"))).toBe(false);
  });

  it("gives the items of the list, also the items moved out", () => {
    const sorted = (rows: { itemId: string; name: string }[]) =>
      [...rows].sort((a, b) => a.itemId.localeCompare(b.itemId));
    expect(sorted(historyItemNames(LIST, SAM.id, db))).toEqual([
      { itemId: ITEM, name: "Milk" },
    ]);
    expect(sorted(historyItemNames(OTHER, SAM.id, db))).toEqual([
      { itemId: ITEM, name: "Milk" },
      { itemId: ITEM_2, name: "Eggs" },
    ]);
  });

  it("gives the last name of one list, as historyListNames", () => {
    act({ type: "renameList", args: { listId: LIST, name: "Joja" } } as never);
    const all = historyListNames(SAM.id, db);
    expect(historyListName(LIST, SAM.id, db)).toBe("Joja");
    expect(all.find((l) => l.listId === LIST)?.name).toBe("Joja");
    expect(historyListName(OTHER, SAM.id, db)).toBe("Oasis");
    expect(historyListName(ITEM, SAM.id, db)).toBeUndefined();
  });
});
