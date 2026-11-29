import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { admins, users } from "@/db/schema";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { isAdmin } from "./admins";
import { readUsers } from "./queries";

let db: Db;

beforeEach(() => {
  db = createTestDb();
});

afterEach(() => {
  db.$client.close();
});

describe("isAdmin (#200)", () => {
  it("is false with no row", () => {
    expect(isAdmin(SAM.id, db)).toBe(false);
    expect(isAdmin("user-unknown", db)).toBe(false);
  });

  it("reads the table at each call: a change applies at once", () => {
    db.insert(admins).values({ userId: SAM.id }).run();
    expect(isAdmin(SAM.id, db)).toBe(true);
    expect(isAdmin(ALEX.id, db)).toBe(false);
    db.delete(admins).where(eq(admins.userId, SAM.id)).run();
    expect(isAdmin(SAM.id, db)).toBe(false);
  });

  it("goes with the user (on delete cascade)", () => {
    db.insert(admins).values({ userId: SAM.id }).run();
    db.delete(users).where(eq(users.id, SAM.id)).run();
    expect(db.select().from(admins).all()).toEqual([]);
  });

  it("refuses a row for no user (foreign key)", () => {
    expect(() =>
      db.insert(admins).values({ userId: "user-unknown" }).run(),
    ).toThrow(/FOREIGN KEY/);
  });
});

describe("readUsers admin (#200)", () => {
  it("gives admin for each user", () => {
    db.insert(admins).values({ userId: ALEX.id }).run();
    const byId = new Map(readUsers(db).map((u) => [u.id, u]));
    expect(byId.get(ALEX.id)?.admin).toBe(true);
    expect(byId.get(SAM.id)?.admin).toBe(false);
  });
});
