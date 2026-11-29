import "fake-indexeddb/auto";
import { Dexie } from "dexie";
import { describe, expect, it } from "vitest";
import { ClientDb } from "./db";

describe("ClientDb version 3 (#182)", () => {
  it("gives the name key to the items of an older version", async () => {
    const name = "upgrade-test";
    const old = new Dexie(name);
    old.version(2).stores({
      lists: "id",
      items: "id, listId",
      serverLists: "id",
      serverItems: "id",
      users: "id",
      outbox: "++seq, &opId",
      meta: "key",
      sections: "key",
      serverSections: "key",
    });
    await old.table("items").bulkPut([
      { id: "a", listId: "l", name: " Oat  Milk " },
      { id: "b", listId: "l", name: "Eggs" },
    ]);
    old.close();

    const db = new ClientDb(name);
    const rows = await db.items.where("nameKey").equals("oat milk").toArray();
    expect(rows.map((r) => r.id)).toEqual(["a"]);
    expect((await db.items.get("b"))?.nameKey).toBe("eggs");
    db.close();
  });
});
