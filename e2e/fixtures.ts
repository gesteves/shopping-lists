// Each spec imports `test` and `expect` from this file (#174). A
// worker-scoped fixture starts one app server with its own database for each
// Playwright worker, and gives its URL to the tests as `baseURL`.
//
// Sessions (#177): each worker signs in one time for each user, and keeps
// the cookies. The `page` and `context` of a test are signed in as Emily.
// `test.use({ user: null })` gives a signed-out page. `signedInPage("haley")`
// gives a page of a second person. The `request` fixture has no cookies, as
// an app that is not signed in. A test that signs out must sign in itself
// (`signIn` in e2e/helpers.ts): sign-out ends the session, and the other
// tests of the worker use the saved session. Emily is an admin (#201);
// Haley is not.
import { execFileSync } from "node:child_process";
import {
  test as base,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";
import {
  E2E_ALLOWED_EMAIL,
  E2E_BASE_PORT,
  E2E_SECOND_EMAIL,
  e2eDatabasePath,
  startServer,
  type E2eServer,
} from "./server";

export { expect } from "@playwright/test";
export type { Page, Locator, APIRequestContext } from "@playwright/test";
export { E2E_ALLOWED_EMAIL, E2E_SECOND_EMAIL } from "./server";

/** The two people of the e2e tests. */
export const USERS = {
  emily: { email: E2E_ALLOWED_EMAIL, name: "Emily" },
  haley: { email: E2E_SECOND_EMAIL, name: "Haley" },
} as const;
export type User = keyof typeof USERS;

type StorageState = Exclude<BrowserContextOptions["storageState"], string>;

/** No cookies and no local storage. */
const SIGNED_OUT: StorageState = { cookies: [], origins: [] };

export const test = base.extend<
  {
    databasePath: string;
    /** The user of `page` and `context`. null: signed out. */
    user: User | null;
    /**
     * A new page in a new context, signed in as `user`. Give options (for
     * example `colorScheme`) to change the context. The test closes it.
     */
    signedInPage: (
      user: User,
      options?: BrowserContextOptions,
    ) => Promise<Page>;
  },
  { server: E2eServer; sessions: Record<User, StorageState> }
>({
  server: [
    async ({}, provide, workerInfo) => {
      // A worker that starts again after a failure has the same
      // parallelIndex. It gets a new database.
      const index = workerInfo.parallelIndex;
      const server = await startServer(
        E2E_BASE_PORT + index,
        e2eDatabasePath(index),
      );
      try {
        await provide(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker", timeout: 90_000 },
  ],
  // Sign in through the stub one time for each user, and keep the cookies.
  // A new worker (also after a failure) has a new database, thus it signs
  // in again.
  sessions: [
    async ({ playwright, server }, provide) => {
      const sessions = {} as Record<User, StorageState>;
      for (const [user, { email, name }] of Object.entries(USERS)) {
        const request = await playwright.request.newContext({
          baseURL: server.url,
          storageState: SIGNED_OUT,
        });
        try {
          const params = new URLSearchParams({ email, name });
          const res = await request.get(`/api/auth/e2e/sign-in?${params}`, {
            maxRedirects: 0,
          });
          if (res.status() !== 302 || res.headers().location !== "/") {
            throw new Error(`The sign-in of ${user} failed: ${res.status()}`);
          }
          sessions[user as User] = await request.storageState();
        } finally {
          await request.dispose();
        }
      }
      // Emily is an admin (#201): only an admin edits the store sections.
      // The admin command (scripts/admin.mjs) needs her account first.
      execFileSync(
        process.execPath,
        ["scripts/admin.mjs", "grant", USERS.emily.email],
        { env: { ...process.env, DATABASE_PATH: server.databasePath } },
      );
      await provide(sessions);
    },
    { scope: "worker" },
  ],
  baseURL: async ({ server }, provide) => provide(server.url),
  databasePath: async ({ server }, provide) => provide(server.databasePath),
  user: ["emily", { option: true }],
  storageState: async ({ user, sessions }, provide) =>
    provide(user ? sessions[user] : SIGNED_OUT),
  // No cookies, also when the page is signed in.
  request: async ({ playwright, baseURL }, provide) => {
    const request = await playwright.request.newContext({
      baseURL,
      storageState: SIGNED_OUT,
    });
    await provide(request);
    await request.dispose();
  },
  signedInPage: async ({ browser, sessions }, provide) => {
    const contexts: BrowserContext[] = [];
    await provide(async (user, options = {}) => {
      // The other options (the device, the service worker) come from the
      // project and test.use.
      const context = await browser.newContext({
        ...options,
        storageState: sessions[user],
      });
      contexts.push(context);
      return context.newPage();
    });
    for (const context of contexts) await context.close();
  },
});
