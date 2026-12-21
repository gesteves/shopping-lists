import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { oauthClients, oauthConsents } from "@/db/schema";
import { clientDisplayName, MAX_CLIENT_NAME } from "@/lib/oauth";
import { DAY_MS } from "@/shared/expiry";
import { setupOAuthHarness } from "@/test/oauth-harness";
import { listConnectedApps, revokeConnectedApp } from "./connected-apps";
import { pruneOAuthClients, UNUSED_CLIENT_DAYS } from "./oauth-clients";

const h = setupOAuthHarness();
const ids = () =>
  h.db
    .select({ id: oauthClients.clientId })
    .from(oauthClients)
    .all()
    .map((c) => c.id);
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);

beforeEach(() => void h.db.delete(oauthClients).run());

describe("pruneOAuthClients", () => {
  it("deletes an old client that nobody approved", async () => {
    const id = await h.registerClient();
    expect(pruneOAuthClients(h.db, daysFromNow(UNUSED_CLIENT_DAYS - 1))).toBe(
      0,
    );
    expect(ids()).toEqual([id]);
    expect(pruneOAuthClients(h.db, daysFromNow(UNUSED_CLIENT_DAYS + 1))).toBe(
      1,
    );
    expect(ids()).toEqual([]);
  });

  it("keeps an approved client, also after a disconnect", async () => {
    const id = await h.registerClient();
    await h.getTokens(id);
    const { userId } = h.db.select().from(oauthConsents).get()!;
    expect(pruneOAuthClients(h.db, daysFromNow(400), 0)).toBe(0);
    expect(revokeConnectedApp(h.db, userId!, id)).toBe(true);
    expect(listConnectedApps(h.db, userId!)).toEqual([]);
    expect(pruneOAuthClients(h.db, daysFromNow(400), 0)).toBe(0);
    expect(ids()).toEqual([id]);
  });

  it("keeps only the newest clients over the maximum", async () => {
    const approved = await h.registerClient();
    await h.getTokens(approved);
    const old = await h.registerClient();
    const b = await h.registerClient();
    const c = await h.registerClient();
    h.db
      .update(oauthClients)
      .set({ createdAt: daysFromNow(-1) })
      .where(eq(oauthClients.clientId, old))
      .run();
    expect(pruneOAuthClients(h.db, new Date(), 2)).toBe(1);
    expect(ids().sort()).toEqual([approved, b, c].sort());
  });

  it("runs at each registration", async () => {
    const old = await h.registerClient();
    h.db
      .update(oauthClients)
      .set({ createdAt: daysFromNow(-UNUSED_CLIENT_DAYS - 1) })
      .run();
    const next = await h.registerClient();
    expect(ids()).toEqual([next]);
    expect(ids()).not.toContain(old);
  });
});

describe("clientDisplayName", () => {
  it("removes the control and direction characters, and cuts the name", () => {
    expect(clientDisplayName(" A\u202e\nB\u2066\u0000 ")).toBe("A B");
    expect(clientDisplayName("Claude 👩‍🍳")).toBe("Claude 👩‍🍳");
    expect(clientDisplayName("\u202e ")).toBeNull();
    expect(clientDisplayName(undefined)).toBeNull();
    const cut = clientDisplayName("x".repeat(5000))!;
    expect(cut).toHaveLength(MAX_CLIENT_NAME);
    expect(cut.endsWith("…")).toBe(true);
  });
});

it("encrypts the Google tokens", async () => {
  const { options } = await h.auth.$context;
  expect(options.account?.encryptOAuthTokens).toBe(true);
});
