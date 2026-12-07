import { afterEach, describe, expect, it, vi } from "vitest";
import { SHOWER_PER_SECOND } from "@/client/emoji-shower";
import { parseShowerRate, showerRateFromEnv } from "./emoji-shower";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseShowerRate", () => {
  it("gives null when not set or empty", () => {
    expect(parseShowerRate(undefined)).toBeNull();
    expect(parseShowerRate("")).toBeNull();
    expect(parseShowerRate(" ")).toBeNull();
  });

  it("reads a number, 0 or more", () => {
    expect(parseShowerRate("60")).toBe(60);
    expect(parseShowerRate(" 2.5 ")).toBe(2.5);
    expect(parseShowerRate("0")).toBe(0);
  });

  it("gives undefined for a bad value", () => {
    expect(parseShowerRate("lots")).toBeUndefined();
    expect(parseShowerRate("-5")).toBeUndefined();
    expect(parseShowerRate("Infinity")).toBeUndefined();
  });
});

describe("showerRateFromEnv", () => {
  it("uses the value, or the default when not set", () => {
    expect(showerRateFromEnv("40")).toBe(40);
    expect(showerRateFromEnv("0")).toBe(0);
    expect(showerRateFromEnv(undefined)).toBe(SHOWER_PER_SECOND);
  });

  it("uses the default for a bad value, with one warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(showerRateFromEnv("lots")).toBe(SHOWER_PER_SECOND);
    expect(showerRateFromEnv("-1")).toBe(SHOWER_PER_SECOND);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
