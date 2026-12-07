// The preferences of a user (#241).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { DEFAULT_PREFERENCES, preferencesSchema } from "@/shared/preferences";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { bus } from "./bus";
import { readPreferences, setPreferences } from "./preferences";
import { readSeqState } from "./queries";

let db: Db;
beforeEach(() => {
  db = createTestDb();
});
afterEach(() => db.$client.close());

describe("preferences", () => {
  it("are the defaults with no row: the shower is on", () => {
    expect(readPreferences(SAM.id, db)).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.emojiShower).toBe(true);
  });

  it("keep a change for the user only", () => {
    expect(setPreferences(SAM.id, { emojiShower: false }, db)).toEqual({
      emojiShower: false,
    });
    expect(readPreferences(SAM.id, db)).toEqual({ emojiShower: false });
    expect(readPreferences(ALEX.id, db)).toEqual({ emojiShower: true });

    expect(setPreferences(SAM.id, { emojiShower: true }, db)).toEqual({
      emojiShower: true,
    });
    expect(readPreferences(SAM.id, db)).toEqual({ emojiShower: true });
  });

  it("keep the old values for a change with no fields", () => {
    setPreferences(SAM.id, { emojiShower: false }, db);
    expect(setPreferences(SAM.id, {}, db)).toEqual({ emojiShower: false });
  });

  it("give undefined for no user", () => {
    expect(
      setPreferences("nobody", { emojiShower: false }, db),
    ).toBeUndefined();
  });

  it("get a seq and a poke, thus the other devices pull them", () => {
    const pokes: number[] = [];
    const listener = ({ seq }: { seq: number }) => pokes.push(seq);
    bus.on("poke", listener);
    try {
      const before = readSeqState(db).seq;
      setPreferences(SAM.id, { emojiShower: false }, db);
      const after = readSeqState(db).seq;
      expect(after).toBeGreaterThan(before);
      expect(pokes).toEqual([after]);
    } finally {
      bus.off("poke", listener);
    }
  });

  it("refuse a bad body", () => {
    expect(preferencesSchema.safeParse({ emojiShower: false }).success).toBe(
      true,
    );
    expect(preferencesSchema.safeParse({ emojiShower: "no" }).success).toBe(
      false,
    );
    expect(preferencesSchema.safeParse({ other: true }).success).toBe(false);
  });
});
