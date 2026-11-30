// Sign-out on the device (#103, #181). The sync engine, the badge, and the
// service worker are fakes. The local data is a real Dexie database.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAM } from "@/test/db";
import { ClientDb, getMeta } from "./db";
import { mutateLocal, resetForUser } from "./sync/local";

const LIST = "11111111-1111-4111-8111-111111111111";
const ENDPOINT = "https://push.example.test/abc";

let db: ClientDb;
let dbCount = 0;
/** The steps of the sign-out, in order. */
const steps: string[] = [];

vi.mock("./db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./db")>();
  return { ...actual, getClientDb: () => db };
});
vi.mock("./sync", () => ({
  getSyncEngine: () => ({ sync: async () => {} }),
  stopSync: async () => {
    steps.push("stop sync");
  },
}));
vi.mock("./sync/local", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sync/local")>();
  return {
    ...actual,
    clearForSignOut: async (target: ClientDb) => {
      steps.push("delete data");
      await actual.clearForSignOut(target);
    },
  };
});
vi.mock("./sections", () => ({
  clearGroupBySection: () => steps.push("delete group setting"),
}));
vi.mock("./ask", () => ({
  clearAsked: () => steps.push("delete ask times"),
}));
vi.mock("./badge", () => ({ clearAppBadge: async () => {} }));
vi.mock("./report", () => ({ reportError: () => {} }));

const subscription = {
  endpoint: ENDPOINT,
  unsubscribe: vi.fn(async () => {
    steps.push("unsubscribe");
    return true;
  }),
};

/** What each server request does: a status, or "network" for an error. */
const server = {
  subscriptions: 200 as number | "network",
  signOut: 200 as number | "network",
};

function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const method = init?.method ?? "GET";
  const path = String(input);
  steps.push(`${method} ${path}`);
  const answer = path.startsWith("/api/auth/sign-out")
    ? server.signOut
    : server.subscriptions;
  if (answer === "network") throw new TypeError("Failed to fetch");
  if (answer !== 200) return new Response(null, { status: answer });
  if (path === "/api/push/subscriptions") {
    return Response.json({
      subscriptions: [{ id: "row-1", endpoint: ENDPOINT }],
    });
  }
  return Response.json({ success: true });
}

beforeEach(async () => {
  steps.length = 0;
  subscription.unsubscribe.mockClear();
  Object.assign(server, { subscriptions: 200, signOut: 200 });
  vi.stubGlobal("navigator", {
    onLine: true,
    serviceWorker: {
      getRegistration: async () => ({
        active: null,
        pushManager: { getSubscription: async () => subscription },
      }),
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => fakeFetch(input, init)),
  );
  db = new ClientDb(`sign-out-test-${++dbCount}`);
  await resetForUser(db, SAM.id);
  await mutateLocal(db, {
    type: "createList",
    args: { listId: LIST, name: "Pelican Town" },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  db.close();
});

/** True if the data of Sam is still on the device. */
async function dataStays() {
  return (
    (await db.outbox.count()) === 1 &&
    (await db.lists.count()) === 1 &&
    (await getMeta(db, "userId")) === SAM.id
  );
}

describe("signOutAndClear", () => {
  it("ends the session on the server first, then clears the device", async () => {
    const { signOutAndClear } = await import("./sign-out");
    expect(await signOutAndClear()).toBe(true);
    expect(steps).toEqual([
      // The device row needs the session.
      "GET /api/push/subscriptions",
      "DELETE /api/push/subscriptions/row-1",
      "POST /api/auth/sign-out",
      // Wait for the sync run before the data goes.
      "stop sync",
      "unsubscribe",
      "delete data",
      "delete group setting",
      "delete ask times",
    ]);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.lists.count()).toBe(0);
    expect(await getMeta(db, "userId")).toBeUndefined();
    expect(await getMeta(db, "clientId")).toBeDefined();
  });

  it("deletes nothing when the server cannot be reached", async () => {
    server.subscriptions = "network";
    server.signOut = "network";
    const { signOutAndClear } = await import("./sign-out");
    expect(await signOutAndClear()).toBe(false);
    expect(steps).not.toContain("stop sync");
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(await dataStays()).toBe(true);
  });

  it("deletes nothing when the server sign-out fails", async () => {
    server.signOut = 500;
    const { signOutAndClear } = await import("./sign-out");
    expect(await signOutAndClear()).toBe(false);
    expect(subscription.unsubscribe).not.toHaveBeenCalled();
    expect(await dataStays()).toBe(true);
  });

  it("deletes nothing and sends no request offline", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const { signOutAndClear } = await import("./sign-out");
    expect(await signOutAndClear()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(await dataStays()).toBe(true);
  });

  it("removes the push subscription of the browser when the request for the device row fails", async () => {
    server.subscriptions = "network";
    const { signOutAndClear } = await import("./sign-out");
    expect(await signOutAndClear()).toBe(true);
    expect(subscription.unsubscribe).toHaveBeenCalled();
    expect(await db.outbox.count()).toBe(0);
  });
});
