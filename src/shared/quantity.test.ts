import { describe, expect, it } from "vitest";
import { INPUT_QUANTITY_MAX, clampQuantity, stepperMax } from "./quantity";

describe("clampQuantity", () => {
  it("keeps a good quantity", () => {
    expect(clampQuantity("3", 1)).toBe(3);
    expect(clampQuantity(" 12 ", 1)).toBe(12);
  });

  it("clamps to 1 and to the maximum", () => {
    expect(clampQuantity("0", 4)).toBe(1);
    expect(clampQuantity("-5", 4)).toBe(1);
    expect(clampQuantity("100", 4)).toBe(INPUT_QUANTITY_MAX);
    expect(INPUT_QUANTITY_MAX).toBe(99);
    expect(clampQuantity("2.7", 4)).toBe(2);
  });

  it("gives the fallback for an empty field or text", () => {
    expect(clampQuantity("", 4)).toBe(4);
    expect(clampQuantity("  ", 4)).toBe(4);
    expect(clampQuantity("abc", 4)).toBe(4);
  });
});

describe("a quantity above the field maximum (#184)", () => {
  it("is the maximum of the field, thus it does not go down", () => {
    expect(stepperMax(1)).toBe(INPUT_QUANTITY_MAX);
    expect(stepperMax(99)).toBe(INPUT_QUANTITY_MAX);
    // An item with 120 from MCP.
    expect(stepperMax(120)).toBe(120);
    expect(stepperMax(5000)).toBe(999);
  });

  it("stays when the field sends its value again", () => {
    // A tap of "+" at the maximum changes nothing, but the field still
    // sends input and change with "120".
    expect(clampQuantity("120", 120, stepperMax(120))).toBe(120);
    expect(clampQuantity("119", 120, stepperMax(120))).toBe(119);
    expect(clampQuantity("150", 120, stepperMax(120))).toBe(120);
  });
});
