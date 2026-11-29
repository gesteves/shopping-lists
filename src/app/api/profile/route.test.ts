// PUT /api/profile (#212). The session check is mocked here: the e2e tests
// use the real session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { readDisplayName } from "@/server/profiles";
import { SAM, createTestDb } from "@/test/db";
import { captureLogs } from "@/test/logs";

let db: Db;
let signedIn = true;

vi.mock("@/lib/session", () => ({
  requireApiUser: async () =>
    signedIn
      ? { ...SAM, googleName: SAM.name, image: null, admin: false }
      : Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/db/client", async (original) => ({
  ...(await original<typeof import("@/db/client")>()),
  getDb: () => db,
}));

const { PUT } = await import("./route");

const put = (body: unknown) =>
  PUT(
    new Request("http://localhost/api/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  db = createTestDb();
  signedIn = true;
});
afterEach(() => db.$client.close());

describe("PUT /api/profile", () => {
  it("gets 401 with no session", async () => {
    signedIn = false;
    expect((await put({ displayName: "Sammy" })).status).toBe(401);
  });

  it("saves the name, and logs no name", async () => {
    const logs = captureLogs();
    const res = await put({ displayName: " Sammy " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Sammy" });
    expect(readDisplayName(SAM.id, db)).toBe("Sammy");
    expect(logs.find("info [auth] display-name")).toEqual([
      `info [auth] display-name user=${SAM.id} reset=no`,
    ]);
    expect(logs.lines.join("\n")).not.toContain("Sammy");
  });

  it("gives the Google name for an empty name", async () => {
    await put({ displayName: "Sammy" });
    const res = await put({ displayName: "" });
    expect(await res.json()).toEqual({ name: SAM.name });
    expect(readDisplayName(SAM.id, db)).toBe(SAM.name);
  });

  it("gets 400 for a long name or other keys", async () => {
    expect((await put({ displayName: "x".repeat(41) })).status).toBe(400);
    expect((await put({ displayName: "a", name: "b" })).status).toBe(400);
    expect((await put({})).status).toBe(400);
  });
});
