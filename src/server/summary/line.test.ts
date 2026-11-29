import { describe, expect, it } from "vitest";
import { copy } from "@/copy";
import { summaryLine } from "./line";
import { summaryKey } from "./worker";

const milk = { name: "Milk", quantity: 1 };
const eggs = { name: "Eggs", quantity: 12 };

describe("summaryLine (#206)", () => {
  const none = { summary: null, summaryKey: null };

  it("is the same line as the lists page of the app", () => {
    expect(summaryLine(none, [])).toBe(copy.lists.nothingToGet);
    expect(summaryLine(none, [milk])).toBe("Milk");
    expect(summaryLine(none, [milk, eggs])).toBe(copy.lists.remaining(2));
  });

  it("gives the summary of Claude only for the items now", () => {
    const list = {
      summary: "Milk and eggs",
      summaryKey: summaryKey([eggs, milk]),
    };
    expect(summaryLine(list, [milk, eggs])).toBe("Milk and eggs");
    // Other items: the summary is old.
    const bread = { name: "Bread", quantity: 1 };
    expect(summaryLine(list, [milk, eggs, bread])).toBe(
      copy.lists.remaining(3),
    );
    // One item left: its name, not the old summary.
    expect(summaryLine(list, [milk])).toBe("Milk");
  });
});
