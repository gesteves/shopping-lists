import Database from "better-sqlite3";
import { expect, test, type Page, E2E_ALLOWED_EMAIL } from "./fixtures";
import { copy } from "../src/copy";
import { gotoReady, signOut } from "./helpers";

// These tests sign in themselves: they start signed out.
test.use({ user: null });

/** Sign in through the stub, as Google would. */
function stubSignIn(page: Page, email: string, name = "Emily") {
  const params = new URLSearchParams({ email, name });
  return page.goto(`/api/auth/e2e/sign-in?${params}`);
}

function userCount(databasePath: string, email: string): number {
  const db = new Database(databasePath, { readonly: true });
  try {
    const row = db
      .prepare("SELECT count(*) AS n FROM users WHERE email = ?")
      .get(email) as { n: number };
    return row.n;
  } finally {
    db.close();
  }
}

test(
  "a signed-out API request gets 401",
  { tag: "@once" },
  async ({ request }) => {
    const pull = await request.get("/api/sync/pull?since=0");
    expect(pull.status()).toBe(401);
    expect(await pull.json()).toEqual({ error: "unauthorized" });
    // The sync and push routes (#177: one test for all of them).
    const push = await request.post("/api/sync/push", {
      data: { clientId: "x", ops: [] },
    });
    expect(push.status()).toBe(401);
    expect((await request.get("/api/push/subscriptions")).status()).toBe(401);
    expect((await request.post("/api/push/test", { data: {} })).status()).toBe(
      401,
    );
    expect((await request.get("/api/push/mutes")).status()).toBe(401);
    expect((await request.get("/api/inbox")).status()).toBe(401);
    expect(
      (await request.post("/api/inbox/read", { data: { lastId: 1 } })).status(),
    ).toBe(401);
  },
);

test("an allowlisted account signs in and out", async ({ page }) => {
  await stubSignIn(page, E2E_ALLOWED_EMAIL);
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("button", { name: copy.header.menu("Emily") }),
  ).toBeVisible();

  // A signed-in user does not see the sign-in page.
  await gotoReady(page, "/sign-in");
  await expect(page).toHaveURL("/");

  await signOut(page);
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
});

test(
  "an account not in the allowlist is rejected",
  { tag: "@once" },
  async ({ page, databasePath }) => {
    const email = "rejected@example.com";
    await stubSignIn(page, email);
    await expect(page).toHaveURL("/sign-in?error=email_not_allowed");
    await expect(
      page.getByRole("alert").filter({ hasText: copy.signIn.emailNotAllowed }),
    ).toBeVisible();
    // A signed-out page request goes to /sign-in.
    await page.goto("/");
    await expect(page).toHaveURL("/sign-in");
    expect(userCount(databasePath, email)).toBe(0);
  },
);
