import { describe, expect, it } from "vitest";
import { fillOutput, stripOutput, type OutputRows } from "./outputs";

const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LIST = "11111111-1111-4111-8111-111111111111";

const rows: OutputRows = {
  item: (id) =>
    id === ITEM
      ? { name: "Oat milk", notes: "2%", url: "https://a.test/" }
      : undefined,
  list: (id) => (id === LIST ? { name: "Gifts" } : undefined),
  section: (key) =>
    key === "baby" ? { label: "Baby", hints: ["Diapers", "Wipes"] } : undefined,
  sectionLabel: (key) => (key === "baby" ? "Baby" : null),
};

describe("stored MCP outputs (#178)", () => {
  it("keeps no text, and gives the same output again", () => {
    const args = { list: "gifts", items: ["milk"], sections: ["Nope"] };
    const output = {
      list_id: LIST,
      name: "Gifts",
      items: [
        {
          item_id: ITEM,
          name: "Oat milk",
          notes: "2%",
          url: "https://a.test/",
          quantity: 2,
          checked: true,
          checked_at: "2026-11-29T10:00:00.000Z",
          section: "baby",
          section_label: "Baby",
          result: "unchecked",
        },
      ],
      sections: [
        { section: "baby", label: "Baby", hints: ["Diapers", "Wipes"] },
        { section: "Nope", label: "Nope", hints: [] },
      ],
      not_found: ["Nope"],
    };
    const stored = stripOutput(output, args);
    const text = JSON.stringify(stored);
    for (const word of ["Gifts", "Oat", "2%", "a.test", "Diapers", "Nope"]) {
      expect(text).not.toContain(word);
    }
    expect(text).toContain(ITEM);
    expect(text).toContain('"unchecked"');
    expect(fillOutput(stored, args, rows)).toEqual(output);
  });

  it("gives null when a row is not there", () => {
    const stored = stripOutput({ list_id: LIST, name: "Gifts" }, {});
    expect(
      fillOutput(stored, {}, { ...rows, list: () => undefined }),
    ).toBeNull();
  });
});
