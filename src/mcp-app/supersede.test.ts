import { describe, expect, it } from "vitest";
import { isNewer, viewKey, type ViewKey } from "./supersede";

function memoryStore() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("viewKey (#206)", () => {
  it("keeps the first time of a tool call", () => {
    const store = memoryStore();
    expect(viewKey("call-1", 100, store, "a")).toEqual({
      key: 100,
      source: "cached",
      id: "a",
    });
    // A reload of the same view: the same key.
    expect(viewKey("call-1", 500, store, "b").key).toBe(100);
    expect(viewKey(7, 300, store, "c")).toMatchObject({
      key: 300,
      source: "cached",
    });
  });

  it("uses the load time with no call ID or no storage", () => {
    expect(viewKey(undefined, 100, memoryStore(), "a")).toEqual({
      key: 100,
      source: "client",
      id: "a",
    });
    expect(viewKey("call-1", 200, null, "b").source).toBe("client");
  });
});

describe("isNewer (#206)", () => {
  const key = (
    k: number,
    id: string,
    source: ViewKey["source"] = "cached",
  ) => ({
    key: k,
    id,
    source,
  });

  it("compares the keys, then the IDs", () => {
    expect(isNewer(key(2, "a"), key(1, "b"))).toBe(true);
    expect(isNewer(key(1, "a"), key(2, "b"))).toBe(false);
    expect(isNewer(key(1, "b"), key(1, "a"))).toBe(true);
  });

  it("does not compare keys of two sources", () => {
    expect(isNewer(key(2, "a", "client"), key(1, "b"))).toBeNull();
  });
});
