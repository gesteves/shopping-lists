import { describe, expect, it } from "vitest";
import { sortItems, type OrderedItem } from "./item-order";

function item(
  name: string,
  updatedAt: number,
  checkedAt: number | null = null,
): OrderedItem {
  return { id: name, name, checked: checkedAt !== null, checkedAt, updatedAt };
}

const names = (items: OrderedItem[]) => sortItems(items).map((i) => i.name);

describe("sortItems", () => {
  it("sorts the unchecked items by name, not by the last update", () => {
    expect(names([item("milk", 3), item("Bread", 1), item("eggs", 2)])).toEqual(
      ["Bread", "eggs", "milk"],
    );
  });

  it("ignores case and accents, and sorts numbers as numbers", () => {
    expect(
      names([
        item("Item 10", 1),
        item("Item 2", 1),
        item("éclair", 1),
        item("Fig", 1),
      ]),
    ).toEqual(["éclair", "Fig", "Item 2", "Item 10"]);
  });

  it("puts the checked items last, the last checked first", () => {
    expect(
      names([
        item("apples", 1, 5),
        item("zucchini", 1),
        item("bread", 9, 2),
        item("carrots", 1, 8),
      ]),
    ).toEqual(["zucchini", "carrots", "apples", "bread"]);
  });

  it("uses the last update of a checked item with no check time", () => {
    const old = { ...item("old", 1, 1), checkedAt: null };
    const recent = { ...item("recent", 7, 1), checkedAt: null };
    expect(names([old, item("mid", 1, 4), recent])).toEqual([
      "recent",
      "mid",
      "old",
    ]);
  });

  it("does not change the input", () => {
    const input = [item("b", 1), item("a", 1)];
    sortItems(input);
    expect(input.map((i) => i.name)).toEqual(["b", "a"]);
  });
});
