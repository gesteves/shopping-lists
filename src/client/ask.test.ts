import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_COOLDOWN_MS } from "@/shared/ops";
import { clearAsked, recentlyAsked, saveAsked } from "./ask";

const COSTCO = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const NOW = 1_764_000_000_000;

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the local cooldown of a request (#224)", () => {
  it("keeps each list for the cooldown only", () => {
    saveAsked([COSTCO], NOW);
    saveAsked([TARGET], NOW + 60_000);
    expect(recentlyAsked(NOW + 60_000)).toEqual(new Set([COSTCO, TARGET]));
    expect(recentlyAsked(NOW + ASK_COOLDOWN_MS)).toEqual(new Set([TARGET]));
    expect(recentlyAsked(NOW + ASK_COOLDOWN_MS + 60_000)).toEqual(new Set());
  });

  it("drops the old entries at a save", () => {
    saveAsked([COSTCO], NOW);
    saveAsked([TARGET], NOW + ASK_COOLDOWN_MS);
    expect(Object.keys(JSON.parse(store.get("shopping-lists.asked")!))).toEqual(
      [TARGET],
    );
  });

  it("is empty after a sign-out, and with bad data", () => {
    saveAsked([COSTCO], NOW);
    clearAsked();
    expect(recentlyAsked(NOW)).toEqual(new Set());
    store.set("shopping-lists.asked", "not json");
    expect(recentlyAsked(NOW)).toEqual(new Set());
    store.set("shopping-lists.asked", JSON.stringify({ [COSTCO]: "x" }));
    expect(recentlyAsked(NOW)).toEqual(new Set());
  });

  it("works when storage refuses", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => saveAsked([COSTCO], NOW)).not.toThrow();
    expect(recentlyAsked(NOW)).toEqual(new Set());
    expect(() => clearAsked()).not.toThrow();
  });
});
