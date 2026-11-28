import { describe, expect, it } from "vitest";
import { serialize } from "@/shared/hlc";
import { opSchema, type OpType } from "@/shared/ops";
import type { ItemRecord, ListRecord } from "@/shared/sync";
import {
  groupBySection,
  groupCount,
  isValidSection,
  localSection,
} from "./sections";
import { applyLocal, type LocalState } from "./sync/apply";

const NODE = "5e5e5e5e-0000-4000-8000-000000000000";
const LIST = "11111111-1111-4111-8111-111111111111";
const LIST_2 = "22222222-2222-4222-8222-222222222222";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const T = 1_764_000_000_000;
const ME = "user-me";

function op(type: OpType, args: Record<string, unknown>) {
  return opSchema.parse({
    opId: crypto.randomUUID(),
    clientId: NODE,
    hlc: serialize({ wall: T, counter: 0, node: NODE }),
    type,
    args,
  });
}

function list(id = LIST): ListRecord {
  return {
    id,
    name: "Whole Foods",
    createdBy: ME,
    createdAt: T - 100,
    updatedBy: ME,
    updatedAt: T - 100,
    updatedVia: "app",
    deletedAt: null,
    summary: null,
    summaryKey: null,
    private: false,
    seq: 1,
  };
}

function item(patch: Partial<ItemRecord> = {}): ItemRecord {
  return {
    id: ITEM,
    listId: LIST,
    name: "Milk",
    quantity: 1,
    notes: "",
    url: "",
    checked: false,
    checkedAt: null,
    outOfStockAt: null,
    section: null,
    sectionAuto: true,
    createdBy: ME,
    createdAt: T - 100,
    updatedBy: ME,
    updatedAt: T - 100,
    updatedVia: "app",
    deletedAt: null,
    seq: 2,
    ...patch,
  };
}

function state(items: ItemRecord[]): LocalState {
  return {
    lists: new Map([list(), list(LIST_2)].map((l) => [l.id, l])),
    items: new Map(items.map((i) => [i.id, i])),
  };
}

describe("groupBySection", () => {
  it("gives the sections by label, and Other last", () => {
    const groups = groupBySection([
      item({ id: "1", name: "Nails", section: "none" }),
      item({ id: "2", name: "Milk", section: "dairy-eggs" }),
      item({ id: "3", name: "Apples", section: "produce" }),
      item({ id: "4", name: "New", section: null }),
      item({ id: "5", name: "Yogurt", section: "dairy-eggs" }),
      item({ id: "6", name: "Old", section: "removed-key" }),
    ]);
    expect(
      groups.map((g) => [g.section?.key ?? "other", g.items.map((i) => i.id)]),
    ).toEqual([
      // By label: "Dairy, Cheese & Eggs" before "Produce".
      ["dairy-eggs", ["2", "5"]],
      ["produce", ["3"]],
      ["other", ["1", "4", "6"]],
    ]);
  });

  it("reads a row from an older server as not sorted", () => {
    const old = item();
    delete old.section;
    delete old.sectionAuto;
    expect(groupBySection([old])[0].section).toBeNull();
  });
});

describe("groupCount", () => {
  it("counts each section, and Other one time", () => {
    expect(groupCount([])).toBe(0);
    // No section, "none", and an old key are all "Other".
    expect(
      groupCount([
        item({ section: null }),
        item({ section: "none" }),
        item({ section: "removed-key" }),
      ]),
    ).toBe(1);
    // One section only: the groups change nothing.
    expect(
      groupCount([item({ section: "snacks" }), item({ section: "snacks" })]),
    ).toBe(1);
    expect(
      groupCount([item({ section: "snacks" }), item({ section: null })]),
    ).toBe(2);
    expect(
      groupCount([
        item({ section: "snacks" }),
        item({ section: "frozen", checked: true, checkedAt: T }),
      ]),
    ).toBe(2);
  });
});

describe("localSection", () => {
  it("takes a selection first, then the newest", () => {
    const rows = [
      item({ id: "1", section: "snacks", updatedAt: T }),
      item({ id: "2", section: "dairy-eggs", sectionAuto: false }),
      item({ id: "3", name: "Eggs", section: "produce" }),
    ];
    expect(localSection(rows, "milk", "")).toBe("dairy-eggs");
    expect(localSection(rows.slice(0, 1), "milk", "")).toBe("snacks");
    expect(localSection(rows, "bread", "")).toBeNull();
    expect(isValidSection("none")).toBe(true);
    expect(isValidSection("auto")).toBe(false);
  });

  it("uses an auto section only for the same notes, and a selection for any notes", () => {
    const rows = [
      item({ id: "1", name: "Cheese", section: "dairy-eggs" }),
      item({
        id: "2",
        name: "Cheese",
        notes: "From the deli counter",
        section: "deli",
      }),
    ];
    expect(localSection(rows, "cheese", " from the deli  counter")).toBe(
      "deli",
    );
    expect(localSection(rows, "cheese", "")).toBe("dairy-eggs");
    expect(localSection(rows, "cheese", "shredded")).toBeNull();
    const picked = [
      ...rows,
      item({ id: "3", name: "Cheese", section: "snacks", sectionAuto: false }),
    ];
    expect(localSection(picked, "Cheese", "shredded")).toBe("snacks");
  });
});

describe("applyLocal with sections", () => {
  it("gives a new item the section of its name on this device", () => {
    const s = state([
      item({ listId: LIST_2, section: "dairy-eggs", sectionAuto: false }),
    ]);
    applyLocal(
      s,
      op("addItem", { itemId: ITEM_2, listId: LIST, name: "MILK" }),
      ME,
    );
    expect(s.items.get(ITEM_2)).toMatchObject({
      section: "dairy-eggs",
      sectionAuto: true,
    });
  });

  it("keeps a selection in the add", () => {
    const s = state([]);
    applyLocal(
      s,
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Milk",
        section: "frozen",
      }),
      ME,
    );
    expect(s.items.get(ITEM)).toMatchObject({
      section: "frozen",
      sectionAuto: false,
    });
  });

  it("does not uncheck on a change of the section only", () => {
    const s = state([item({ checked: true, checkedAt: T - 10 })]);
    applyLocal(
      s,
      op("updateItem", { itemId: ITEM, fields: { section: "dairy-eggs" } }),
      ME,
    );
    expect(s.items.get(ITEM)).toMatchObject({
      checked: true,
      section: "dairy-eggs",
      sectionAuto: false,
    });
  });

  it("clears the auto section on a rename, and keeps a selection", () => {
    const s = state([
      item({ section: "dairy-eggs" }),
      item({
        id: ITEM_2,
        name: "Bread",
        section: "bakery",
        sectionAuto: false,
      }),
    ]);
    applyLocal(
      s,
      op("updateItem", { itemId: ITEM, fields: { name: "Nails" } }),
      ME,
    );
    applyLocal(
      s,
      op("updateItem", { itemId: ITEM_2, fields: { name: "Bagels" } }),
      ME,
    );
    expect(s.items.get(ITEM)?.section).toBeNull();
    expect(s.items.get(ITEM_2)?.section).toBe("bakery");
  });

  it("clears the auto section on a change of the notes", () => {
    const s = state([item({ section: "dairy-eggs" })]);
    applyLocal(
      s,
      op("updateItem", { itemId: ITEM, fields: { notes: "frozen" } }),
      ME,
    );
    expect(s.items.get(ITEM)?.section).toBeNull();
  });

  it("goes back to Auto", () => {
    const s = state([item({ section: "frozen", sectionAuto: false })]);
    applyLocal(
      s,
      op("updateItem", { itemId: ITEM, fields: { section: null } }),
      ME,
    );
    expect(s.items.get(ITEM)).toMatchObject({
      section: null,
      sectionAuto: true,
    });
  });
});
