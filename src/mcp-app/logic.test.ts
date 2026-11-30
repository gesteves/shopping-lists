import { describe, expect, it } from "vitest";
import {
  calls,
  editFields,
  groupItems,
  limitGroups,
  receiptOf,
  routeResult,
  splitChecked,
  stepQuantity,
  urlHost,
  viewData,
  type ViewItem,
} from "./logic";

let next = 0;
function item(fields: Partial<ViewItem> = {}): ViewItem {
  next += 1;
  return {
    item_id: `id-${next}`,
    name: `Item ${next}`,
    quantity: 1,
    notes: "",
    url: "",
    checked: false,
    out_of_stock: false,
    section: null,
    section_label: null,
    ...fields,
  };
}

describe("viewData", () => {
  it("knows the output of list_lists and get_list", () => {
    expect(viewData({ lists: [] })).toEqual({ mode: "index", lists: [] });
    const list = {
      list_id: "l",
      name: "Costco",
      private: false,
      version: "1.a",
      items: [],
    };
    expect(viewData(list)).toEqual({ mode: "list", list });
  });

  it("needs the version of a list: add_items has list_id and items (#206)", () => {
    expect(viewData({ list_id: "l", name: "Costco", items: [] })).toBeNull();
  });

  it("gives null for another output", () => {
    expect(viewData(undefined)).toBeNull();
    expect(viewData({ list_id: "l", name: "Costco" })).toBeNull();
    expect(viewData("text")).toBeNull();
  });
});

describe("receiptOf (#207)", () => {
  const items = {
    list_id: "l",
    name: "Costco",
    deleted: [{ item_id: "i", name: "Milk" }],
  };

  it("makes the undo card of a delete", () => {
    expect(receiptOf("delete_items", items)).toEqual({
      kind: "items",
      listId: "l",
      listName: "Costco",
      items: [{ item_id: "i", name: "Milk" }],
    });
    expect(
      receiptOf("clear_checked", { ...items, changed_items: 1 }),
    ).toMatchObject({ kind: "items" });
    expect(
      receiptOf("delete_list", {
        list_id: "l",
        name: "Costco",
        deleted_items: 3,
      }),
    ).toEqual({ kind: "list", listId: "l", listName: "Costco", itemCount: 3 });
    // No tool name: the shape tells.
    expect(receiptOf(undefined, items)).toMatchObject({ kind: "items" });
  });

  it("gives null for another tool or output", () => {
    expect(receiptOf("get_list", items)).toBeNull();
    expect(receiptOf("delete_items", { list_id: "l" })).toBeNull();
  });

  it("routes a delete to the card", () => {
    expect(routeResult("delete_items", items)).toMatchObject({
      kind: "show",
      data: { mode: "receipt" },
    });
  });
});

describe("routeResult (#206)", () => {
  const list = {
    list_id: "l",
    name: "Costco",
    private: false,
    version: "1.a",
    items: [],
  };
  const added = {
    list_id: "l",
    name: "Costco",
    items: [{ item_id: "i", name: "Milk", result: "added" }],
  };

  it("shows the output of get_list and list_lists", () => {
    expect(routeResult("get_list", list)).toEqual({
      kind: "show",
      data: { mode: "list", list },
    });
    expect(routeResult(undefined, { lists: [] })).toEqual({
      kind: "show",
      data: { mode: "index", lists: [] },
    });
  });

  it("loads the list that add_items or create_list names", () => {
    expect(routeResult("add_items", added)).toEqual({
      kind: "load",
      listId: "l",
    });
    expect(
      routeResult("create_list", { list_id: "l", name: "Costco" }),
    ).toEqual({ kind: "load", listId: "l" });
    // No tool name: the shape tells. A list has a version.
    expect(routeResult(undefined, added)).toEqual({
      kind: "load",
      listId: "l",
    });
  });

  it("gives null for another output", () => {
    expect(routeResult("search_items", { items: [] })).toBeNull();
    expect(routeResult("get_history", { list_id: "l" })).toBeNull();
    expect(routeResult(undefined, "text")).toBeNull();
  });
});

describe("groupItems", () => {
  const produce = { section: "produce", section_label: "Produce" };
  const bakery = { section: "bakery", section_label: "Bakery" };

  it("sorts the groups by label, with Other last, and keeps the item order", () => {
    const a = item(produce);
    const b = item({ section: "none", section_label: "No section" });
    const c = item(bakery);
    const d = item(produce);
    const e = item();
    expect(groupItems([a, b, c, d, e])).toEqual([
      { label: "Bakery", items: [c] },
      { label: "Produce", items: [a, d] },
      { label: null, items: [b, e] },
    ]);
  });

  it("gives one group with no label when the groups change nothing", () => {
    const a = item(produce);
    const b = item(produce);
    expect(groupItems([a, b])).toEqual([{ label: null, items: [a, b] }]);
    const c = item();
    expect(groupItems([c])).toEqual([{ label: null, items: [c] }]);
    expect(groupItems([])).toEqual([{ label: null, items: [] }]);
  });
});

describe("limitGroups (#204)", () => {
  it("keeps the first items in group order, and counts the others", () => {
    const [a, b, c, d] = [item(), item(), item(), item()];
    const groups = [
      { label: "Bakery", items: [a, b] },
      { label: "Produce", items: [c] },
      { label: null, items: [d] },
    ];
    expect(limitGroups(groups, 3)).toEqual({
      groups: [
        { label: "Bakery", items: [a, b] },
        { label: "Produce", items: [c] },
      ],
      hidden: 1,
    });
    expect(limitGroups(groups, 1)).toEqual({
      groups: [{ label: "Bakery", items: [a] }],
      hidden: 3,
    });
    expect(limitGroups(groups, 8)).toEqual({ groups, hidden: 0 });
  });
});

describe("splitChecked", () => {
  it("splits the items and keeps the order", () => {
    const a = item({ checked: true });
    const b = item();
    const c = item({ checked: true });
    expect(splitChecked([a, b, c])).toEqual({ open: [b], done: [a, c] });
  });
});

describe("stepQuantity", () => {
  it("stays from 1 to the maximum of the app", () => {
    expect(stepQuantity(1, -1)).toBe(1);
    expect(stepQuantity(1, 1)).toBe(2);
    expect(stepQuantity(99, 1)).toBe(99);
  });

  it("keeps a larger quantity from MCP (#184)", () => {
    expect(stepQuantity(120, 1)).toBe(120);
    expect(stepQuantity(120, -1)).toBe(119);
  });
});

describe("calls", () => {
  it("gives each write its own idempotency_key", () => {
    const first = calls.setChecked("l", "i", true);
    const second = calls.setChecked("l", "i", true);
    expect(first).toMatchObject({
      name: "view_check_items",
      arguments: { list: "l", items: ["i"] },
    });
    expect(first.arguments.idempotency_key).toEqual(expect.any(String));
    expect(first.arguments.idempotency_key).not.toBe(
      second.arguments.idempotency_key,
    );
    expect(calls.setChecked("l", "i", false).name).toBe("view_uncheck_items");
  });

  it("makes the add and update calls", () => {
    expect(calls.add("l", "Milk")).toMatchObject({
      name: "view_add_items",
      arguments: { list: "l", items: [{ name: "Milk" }] },
    });
    expect(calls.update("l", "i", { quantity: 3 })).toMatchObject({
      name: "view_update_item",
      arguments: { list: "l", item: "i", quantity: 3 },
    });
  });

  it("makes the reads with no key", () => {
    expect(calls.getList("l")).toEqual({
      name: "get_list",
      arguments: { list: "l" },
    });
    expect(calls.listVersion("l")).toEqual({
      name: "list_version",
      arguments: { list: "l" },
    });
  });
});

describe("editFields", () => {
  const base = item({ name: "Milk", notes: "2%" });

  it("gives only the fields that changed", () => {
    expect(
      editFields(base, {
        name: " Oat milk ",
        notes: "2%",
        out_of_stock: false,
      }),
    ).toEqual({ name: "Oat milk" });
    expect(
      editFields(base, { name: "Milk", notes: "", out_of_stock: true }),
    ).toEqual({ notes: "", out_of_stock: true });
  });

  it("gives null with no change, and keeps the name if it is empty", () => {
    expect(
      editFields(base, { name: "Milk", notes: "2%", out_of_stock: false }),
    ).toBeNull();
    expect(
      editFields(base, { name: "  ", notes: "2%", out_of_stock: false }),
    ).toBeNull();
  });
});

describe("urlHost", () => {
  it("gives the host without www", () => {
    expect(urlHost("https://www.example.com/item/1")).toBe("example.com");
    expect(urlHost("not a url")).toBe("");
  });
});
