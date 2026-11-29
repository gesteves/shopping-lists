import { describe, expect, it } from "vitest";
import { isBlankName, nameKey } from "./names";

describe("nameKey", () => {
  it("makes lowercase, trims, and collapses white space", () => {
    expect(nameKey("  Oat   Milk ")).toBe("oat milk");
    expect(nameKey("OAT\tmilk\n")).toBe("oat milk");
    expect(nameKey("oat milk")).toBe("oat milk");
  });

  it("gives one key for the composed and decomposed forms", () => {
    expect(nameKey("Café")).toBe(nameKey("Café"));
  });

  it("keeps other characters", () => {
    expect(nameKey("2% Milk (1 gal)")).toBe("2% milk (1 gal)");
  });
});

describe("isBlankName", () => {
  it("is true for a name with no visible character (#184)", () => {
    expect(isBlankName("")).toBe(true);
    expect(isBlankName("   \t\n")).toBe(true);
    // Zero-width space, joiners, word joiner, BOM, and soft hyphen.
    expect(isBlankName("\u200b\u200b")).toBe(true);
    expect(isBlankName(" \u200c\u200d\u2060\ufeff\u00ad ")).toBe(true);
    // Hangul fillers and the braille blank look empty too.
    expect(isBlankName("\u3164")).toBe(true);
    expect(isBlankName("\u2800")).toBe(true);
  });

  it("is false for a name with a visible character", () => {
    expect(isBlankName("Milk")).toBe(false);
    expect(isBlankName("\u200bMilk\u200b")).toBe(false);
    expect(isBlankName("🥛")).toBe(false);
    // A family emoji has joiners between visible characters.
    expect(isBlankName("👨‍👩‍👧")).toBe(false);
    expect(isBlankName("2%")).toBe(false);
  });
});
