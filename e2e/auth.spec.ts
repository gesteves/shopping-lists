import Database from "better-sqlite3";
import { expect, test, type Page, E2E_ALLOWED_EMAIL } from "./fixtures";
import { copy } from "../src/copy";
import { userMenu } from "./helpers";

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

test("a signed-out page request goes to /sign-in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
});

test(
  "a signed-out API request gets 401",
  { tag: "@once" },
  async ({ request }) => {
    const res = await request.get("/api/sync/pull?since=0");
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  },
);

test("an allowlisted account signs in and out", async ({ page }) => {
  await stubSignIn(page, E2E_ALLOWED_EMAIL);
  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("button", { name: copy.header.menu("Emily") }),
  ).toBeVisible();

  // A signed-in user does not see the sign-in page.
  await page.goto("/sign-in");
  await expect(page).toHaveURL("/");

  await userMenu(page, copy.header.signOut);
  await expect(page).toHaveURL("/sign-in");
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
});

test("an account not in the allowlist is rejected", async ({
  page,
  databasePath,
}, testInfo) => {
  const email = `rejected-${testInfo.project.name}@example.com`;
  await stubSignIn(page, email);
  await expect(page).toHaveURL("/sign-in?error=email_not_allowed");
  await expect(
    page.getByRole("alert").filter({ hasText: copy.signIn.emailNotAllowed }),
  ).toBeVisible();
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
  expect(userCount(databasePath, email)).toBe(0);
});
