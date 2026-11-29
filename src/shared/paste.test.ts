import { describe, expect, it } from "vitest";
import { ITEM_NAME_MAX } from "./ops";
import { pastePlan, pastedNames } from "./paste";
import type { ItemRecord } from "./sync";

const LIST = "11111111-1111-4111-8111-111111111111";

function item(patch: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    listId: LIST,
    name: "Milk",
    quantity: 1,
    notes: "",
    url: "",
    checked: false,
    checkedAt: null,
    outOfStockAt: null,
    createdBy: "u",
    createdAt: 1,
    updatedBy: "u",
    updatedAt: 1,
    updatedVia: "app",
    deletedAt: null,
    seq: 1,
    ...patch,
  };
}

describe("pastedNames", () => {
  it("gives one name for each line (#184)", () => {
    expect(pastedNames("milk\neggs")).toEqual(["milk", "eggs"]);
    expect(pastedNames(" Milk \r\n\r\nEggs\r\n  \n\u200b\nBread\n")).toEqual([
      "Milk",
      "Eggs",
      "Bread",
    ]);
  });

  it("is null for one line: the browser pastes it", () => {
    expect(pastedNames("milk")).toBeNull();
    expect(pastedNames("milk\n")).toBeNull();
    expect(pastedNames("\n\n")).toBeNull();
    expect(pastedNames("")).toBeNull();
  });

  it("cuts a long line at the name limit, not in a character", () => {
    const long = "a".repeat(ITEM_NAME_MAX - 1) + "🥛🥛";
    const [first] = pastedNames(`${long}\neggs`)!;
    expect(first).toBe("a".repeat(ITEM_NAME_MAX - 1));
    expect(pastedNames(`${"b".repeat(500)}\neggs`)![0]).toHaveLength(
      ITEM_NAME_MAX,
    );
  });
});

describe("pastePlan", () => {
  let n = 0;
  const newId = () => `new-${++n}`;

  it("adds each name, with the defaults", () => {
    n = 0;
    const plan = pastePlan(["Milk", "Eggs"], LIST, [], newId);
    expect(plan.added).toEqual(["Milk", "Eggs"]);
    expect(plan.requests).toEqual([
      {
        type: "addItem",
        args: {
          itemId: "new-1",
          listId: LIST,
          name: "Milk",
          quantity: 1,
          notes: "",
          url: "",
        },
      },
      {
        type: "addItem",
        args: {
          itemId: "new-2",
          listId: LIST,
          name: "Eggs",
          quantity: 1,
          notes: "",
          url: "",
        },
      },
    ]);
  });

  it("obeys the dedupe rules of an add", () => {
    const items = [
      item({ id: "milk", name: "Milk", checked: true, checkedAt: 1 }),
      item({ id: "eggs", name: "Eggs" }),
      item({ id: "gone", name: "Bread", deletedAt: 5 }),
    ];
    const plan = pastePlan(
      ["milk", " EGGS", "Bread", "bread", "Butter"],
      LIST,
      items,
      newId,
    );
    // A checked match is unchecked; an unchecked match does not change. A
    // name two times in the paste is one item.
    expect(plan.unchecked).toEqual(["milk"]);
    expect(plan.onList).toEqual([" EGGS"]);
    expect(plan.added).toEqual(["Bread", "Butter"]);
    expect(plan.requests.map((r) => r.type)).toEqual([
      "uncheck",
      "addItem",
      "addItem",
    ]);
    expect(plan.requests[0]).toEqual({
      type: "uncheck",
      args: { itemId: "milk" },
    });
  });
});
