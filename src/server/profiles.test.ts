// The display name (#212).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { profiles, users } from "@/db/schema";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { cleanDisplayName, displayNameSchema } from "@/shared/profile";
import { bus } from "./bus";
import { readDisplayName, setDisplayName } from "./profiles";
import { readPeople, readSeqState, readUsers } from "./queries";

let db: Db;
beforeEach(() => {
  db = createTestDb();
});
afterEach(() => db.$client.close());

const row = (userId: string) =>
  db.select().from(profiles).where(eq(profiles.userId, userId)).get();

describe("display name", () => {
  it("is the Google name by default", () => {
    expect(readDisplayName(SAM.id, db)).toBe(SAM.name);
    expect(readDisplayName("nobody", db)).toBeUndefined();
  });

  it("is the saved name, for the pull and the server", () => {
    expect(setDisplayName(SAM.id, "  Sammy   the  Great ", db)).toEqual({
      name: "Sammy the Great",
      reset: false,
    });
    expect(readDisplayName(SAM.id, db)).toBe("Sammy the Great");
    const pulled = new Map(readUsers(db).map((u) => [u.id, u]));
    expect(pulled.get(SAM.id)?.name).toBe("Sammy the Great");
    expect(pulled.get(ALEX.id)?.name).toBe(ALEX.name);
    // The pull does not get the Google name.
    expect(pulled.get(SAM.id)).not.toHaveProperty("googleName");
    expect(readPeople(db).find((u) => u.id === SAM.id)).toMatchObject({
      name: "Sammy the Great",
      googleName: SAM.name,
    });
  });

  it("goes back to the Google name when empty, blank, or the same", () => {
    for (const value of ["", "   ", "\u200b", SAM.name]) {
      setDisplayName(SAM.id, "Sammy", db);
      expect(setDisplayName(SAM.id, value, db)).toEqual({
        name: SAM.name,
        reset: true,
      });
      expect(row(SAM.id)).toBeUndefined();
    }
  });

  it("stays after a change of the Google name (a new sign-in)", () => {
    setDisplayName(SAM.id, "Sammy", db);
    db.update(users).set({ name: "Samuel" }).where(eq(users.id, SAM.id)).run();
    expect(readDisplayName(SAM.id, db)).toBe("Sammy");
  });

  it("follows the Google name when there is no display name", () => {
    db.update(users).set({ name: "Samuel" }).where(eq(users.id, SAM.id)).run();
    expect(readDisplayName(SAM.id, db)).toBe("Samuel");
  });

  it("gets a seq and a poke, thus the clients pull it", () => {
    const pokes: number[] = [];
    const listener = ({ seq }: { seq: number }) => pokes.push(seq);
    bus.on("poke", listener);
    try {
      const before = readSeqState(db).seq;
      setDisplayName(SAM.id, "Sammy", db);
      const after = readSeqState(db).seq;
      expect(after).toBe(before + 1);
      expect(pokes).toEqual([after]);
    } finally {
      bus.off("poke", listener);
    }
  });

  it("does nothing for no user", () => {
    expect(setDisplayName("nobody", "Ghost", db)).toBeUndefined();
  });
});

describe("displayNameSchema", () => {
  it("takes a name of at most 40 characters, also an empty one", () => {
    expect(displayNameSchema.safeParse({ displayName: "" }).success).toBe(true);
    expect(
      displayNameSchema.safeParse({ displayName: "x".repeat(40) }).success,
    ).toBe(true);
    expect(
      displayNameSchema.safeParse({ displayName: "x".repeat(41) }).success,
    ).toBe(false);
  });

  it("refuses control characters and other keys", () => {
    expect(displayNameSchema.safeParse({ displayName: "a\nb" }).success).toBe(
      false,
    );
    expect(
      displayNameSchema.safeParse({ displayName: "a", name: "b" }).success,
    ).toBe(false);
  });

  it("cleanDisplayName trims and joins white space", () => {
    expect(cleanDisplayName("  Em \t Smith ")).toBe("Em Smith");
    expect(cleanDisplayName("\u200b\u200b")).toBe("");
  });
});
