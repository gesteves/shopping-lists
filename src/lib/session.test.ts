// `admin` in CurrentUser (#200). The session comes from a fake Better Auth.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { admins } from "@/db/schema";
import { setDisplayName } from "@/server/profiles";
import { SAM, createTestDb } from "@/test/db";

let db: Db;
const getSession = vi.fn();

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("./auth", () => ({ getAuth: () => ({ api: { getSession } }) }));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => db,
}));

beforeEach(() => {
  db = createTestDb();
  vi.stubEnv("ALLOWED_EMAILS", SAM.email);
  getSession.mockResolvedValue({
    user: { id: SAM.id, name: SAM.name, email: SAM.email, image: null },
  });
});

afterEach(() => {
  db.$client.close();
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** A new module each time: getCurrentUser is a React cache. */
async function currentUser() {
  const { getCurrentUser } = await import("./session");
  return getCurrentUser();
}

describe("getCurrentUser admin (#200)", () => {
  it("is false for a user who is not an admin", async () => {
    expect(await currentUser()).toEqual({
      id: SAM.id,
      name: SAM.name,
      googleName: SAM.name,
      email: SAM.email,
      image: null,
      admin: false,
    });
  });

  it("is true for an admin", async () => {
    db.insert(admins).values({ userId: SAM.id }).run();
    expect(await currentUser()).toMatchObject({ id: SAM.id, admin: true });
  });

  it("an admin who is not in ALLOWED_EMAILS has no access", async () => {
    db.insert(admins).values({ userId: SAM.id }).run();
    vi.stubEnv("ALLOWED_EMAILS", "someone-else@example.com");
    expect(await currentUser()).toBeNull();
  });
});

describe("getCurrentUser name (#212)", () => {
  it("gives the display name, and the Google name apart", async () => {
    setDisplayName(SAM.id, "Sammy", db);
    expect(await currentUser()).toMatchObject({
      name: "Sammy",
      googleName: SAM.name,
    });
  });
});
