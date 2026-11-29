import { randomUUID } from "node:crypto";
import { expect, test, type Page, E2E_SECOND_EMAIL } from "./fixtures";
import { copy } from "../src/copy";
import { serialize } from "../src/shared/hlc";
import {
  authorizePath,
  createList,
  escapeRegExp,
  listIndex,
  openList,
  outboxCount,
  registerClient,
  signIn,
  synced,
  gotoReady,
  reloadReady,
  signOut,
  pullAll,
  userMenu,
} from "./helpers";

// The service worker is blocked by default (playwright.config.ts).
test.use({ serviceWorkers: "allow" });

/**
 * Check `read` again and again for `ms`: a check that the worker must not
 * change something (#176). A fixed wait checks only one time.
 */
async function holds<T>(
  read: () => Promise<T>,
  check: (value: T) => void,
  ms = 1_000,
) {
  const end = Date.now() + ms;
  do {
    check(await read());
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (Date.now() < end);
}

/** Wait until the service worker controls the page. */
async function controlled(page: Page) {
  await page.waitForFunction(() => navigator.serviceWorker?.controller);
}

test(
  "the service worker file needs no session and is not cached",
  { tag: "@once" },
  async ({ request }) => {
    const res = await request.get("/sw.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toBe("no-cache");
    expect(res.headers()["content-type"]).toContain("javascript");
    expect(await res.text()).toContain("/~offline");
  },
);

test(
  "the manifest has what an install needs",
  { tag: "@once" },
  async ({ request }) => {
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(manifest).toMatchObject({
      name: copy.app.name,
      short_name: copy.app.shortName,
      start_url: "/",
      display: "standalone",
    });
    const sizes = (purpose: string) =>
      manifest.icons
        .filter((i: { purpose?: string }) => (i.purpose ?? "any") === purpose)
        .map((i: { sizes: string }) => i.sizes);
    expect(sizes("any")).toEqual(
      expect.arrayContaining(["192x192", "512x512"]),
    );
    expect(sizes("maskable")).toContain("512x512");
    for (const icon of manifest.icons) {
      expect((await request.get(icon.src)).status(), icon.src).toBe(200);
    }
  },
);

test("Chrome finds no installability errors", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "The check uses the Chrome protocol.");
  await signIn(page);
  await controlled(page);
  const cdp = await page.context().newCDPSession(page);
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  expect(installabilityErrors).toEqual([]);
});

test("the app opens offline, takes a change, and syncs it online", async ({
  page,
  context,
}) => {
  await signIn(page);
  await controlled(page);

  const name = `Camping ${randomUUID().slice(0, 8)}`;
  await createList(page, name);
  // A list that this device does not open online, as from the other person.
  const other = `Hiking ${randomUUID().slice(0, 8)}`;
  const otherId = await pushList(page, other);
  await expect(
    listIndex(page).getByRole("link", { name: other }),
  ).toBeVisible();
  await openList(page, name);
  const listUrl = page.url();
  await synced(page);
  // A load through the worker, so it saves the page.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: new RegExp(`^${escapeRegExp(copy.sync.offline)}`) }),
  ).toBeVisible();

  await page.getByLabel(copy.addBar.name).fill("Candles");
  await page.getByLabel(copy.addBar.name).press("Enter");
  await expect(page.getByRole("checkbox", { name: /^Candles/ })).toBeVisible();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: copy.sync.offlineWithChanges(1) }),
  ).toBeVisible();

  // A list that this device did not open online: the list shell (#103).
  await page.goto(`/lists/${otherId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: other }),
  ).toBeVisible();
  // The section editor: the app caches it with each page (#182).
  await page.goto("/settings/sections");
  await expect(
    page.getByRole("heading", { level: 1, name: copy.sections.title }),
  ).toBeVisible();
  // A page that this device never opened gets the offline page.
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: copy.offline.heading }),
  ).toBeVisible();

  await context.setOffline(false);
  await page.goto(listUrl);
  await synced(page);
  expect((await pullAll(page.request)).items).toContainEqual(
    expect.objectContaining({ name: "Candles" }),
  );
});

/** Make a list through the sync API, as another device does. */
async function pushList(page: Page, name: string) {
  const clientId = randomUUID();
  const listId = randomUUID();
  const res = await page.request.post("/api/sync/push", {
    data: {
      clientId,
      ops: [
        {
          opId: randomUUID(),
          clientId,
          hlc: serialize({ wall: Date.now(), counter: 0, node: clientId }),
          type: "createList",
          args: { listId, name },
        },
      ],
    },
  });
  expect(res.status()).toBe(200);
  return listId;
}

/** The names of the lists in IndexedDB, and the page caches. */
function deviceState(page: Page) {
  return page.evaluate(async () => {
    const lists = await new Promise<string[]>((resolve, reject) => {
      const open = indexedDB.open("shopping-lists");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains("lists")) {
          db.close();
          return resolve([]);
        }
        const all = db.transaction("lists").objectStore("lists").getAll();
        all.onsuccess = () => {
          resolve(all.result.map((l: { name: string }) => l.name));
          db.close();
        };
      };
    });
    const pages: string[] = [];
    for (const name of await caches.keys()) {
      if (name.includes("precache")) continue;
      const cache = await caches.open(name);
      for (const request of await cache.keys()) pages.push(request.url);
    }
    return { lists, pages };
  });
}

test("sign-out leaves no data of the user on the device", async ({
  page,
  context,
}) => {
  await signIn(page);
  await controlled(page);
  const name = `Private ${randomUUID().slice(0, 8)}`;
  await createList(page, name);
  await openList(page, name);
  await synced(page);
  await page.reload();
  expect((await deviceState(page)).lists).toContain(name);

  await gotoReady(page, "/settings");
  const cookies = await context.cookies();
  await signOut(page);
  const after = await deviceState(page);
  expect(after.lists).toEqual([]);
  // The worker does not cache the sign-in page either (#117). The full load
  // of the sign-in page gets the manifest again (#181), and the worker can
  // cache it: it has no data of the user.
  expect(
    after.pages.filter((url) => !url.endsWith("/manifest.webmanifest")),
  ).toEqual([]);

  // Offline, the pages of the user are gone too.
  await context.setOffline(true);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: copy.offline.heading }),
  ).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
  await context.setOffline(false);

  // The session is gone on the server too: the old cookie does not work
  // (#181).
  await context.addCookies(cookies);
  await page.goto("/");
  await expect(page).toHaveURL("/sign-in");
});

test("an offline sign-out deletes nothing and tells the user (#181)", async ({
  page,
  context,
}) => {
  await signIn(page);
  await controlled(page);
  const name = `Offline ${randomUUID().slice(0, 8)}`;
  await createList(page, name);
  await openList(page, name);
  await synced(page);
  await reloadReady(page);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  await context.setOffline(true);
  await page.getByLabel(copy.addBar.name).fill("Lantern");
  await page.getByLabel(copy.addBar.name).press("Enter");
  await expect.poll(() => outboxCount(page)).toBe(1);
  const before = await deviceState(page);
  const url = page.url();
  await userMenu(page, copy.header.signOut);
  await expect(
    page.locator("wa-toast-item", { hasText: copy.header.signOutFailed }),
  ).toBeVisible();
  await expect(page).toHaveURL(url);
  // The list, the change that did not sync, and the cached pages stay.
  expect(await outboxCount(page)).toBe(1);
  const state = await deviceState(page);
  expect(state.lists).toContain(name);
  expect(state.pages).toEqual(expect.arrayContaining(before.pages));

  // Online, the session is still there, and the change syncs.
  await context.setOffline(false);
  await page.goto("/");
  await expect(page).toHaveURL("/");
  await synced(page);
  expect((await pullAll(page.request)).items).toContainEqual(
    expect.objectContaining({ name: "Lantern" }),
  );
});

test("a cached page of the last user does not delete the outbox of the next user", async ({
  page,
  context,
}) => {
  // Emily opens Settings. The worker keeps the page, with the user ID of Emily.
  await signIn(page);
  await controlled(page);
  await page.goto("/settings");
  await reloadReady(page);

  // Haley signs in on the same browser, with no sign-out, and makes a change
  // offline.
  await signIn(page, E2E_SECOND_EMAIL, "Haley");
  const name = `Haley ${randomUUID().slice(0, 8)}`;
  await createList(page, name);
  await synced(page);
  await reloadReady(page);
  await expect(listIndex(page).getByRole("link", { name })).toBeVisible();
  await context.setOffline(true);
  await openList(page, name);
  await page.getByLabel(copy.addBar.name).fill("Rope");
  await page.getByLabel(copy.addBar.name).press("Enter");
  await expect.poll(() => outboxCount(page)).toBe(1);

  // Offline, the cached Settings page of Emily starts. The session cannot show
  // the user, thus the data of Haley stays.
  await gotoReady(page, "/settings");
  await holds(
    () => outboxCount(page),
    (count) => expect(count).toBe(1),
  );

  // Online, a page of Haley syncs the change.
  await context.setOffline(false);
  await page.goto("/");
  await synced(page);
  expect((await pullAll(page.request)).items).toContainEqual(
    expect.objectContaining({ name: "Rope" }),
  );
});

/** The copy of a URL in the page cache of the worker, or null. */
function cachedPage(page: Page, url: string) {
  return page.evaluate(async (url) => {
    const cache = await caches.open("pages");
    const res = await cache.match(url, { ignoreVary: true });
    if (!res) return null;
    const { status, type, redirected } = res;
    return { status, type, redirected, body: await res.text() };
  }, url);
}

test("an expired session does not replace a cached list page (#117)", async ({
  page,
  context,
}) => {
  await signIn(page);
  await controlled(page);
  const name = `Picnic ${randomUUID().slice(0, 8)}`;
  const listId = await pushList(page, name);
  const heading = page.getByRole("heading", { level: 1, name });
  await page.goto(`/lists/${listId}`);
  await expect(heading).toBeVisible();
  await synced(page);
  // A load through the worker, so it saves the page.
  await page.reload();
  await expect(heading).toBeVisible();
  const listUrl = page.url();
  await expect
    .poll(async () => (await cachedPage(page, listUrl))?.status)
    .toBe(200);
  const cookies = await context.cookies();

  // No session cookie: src/proxy.ts sends a 307 to /sign-in. The worker
  // gets an opaque redirect with status 0.
  await context.clearCookies();
  await page.goto(listUrl);
  await expect(page).toHaveURL("/sign-in");
  // The worker writes the cache after the response: the copy must stay.
  await holds(
    () => cachedPage(page, listUrl),
    (cached) => expect(cached).toMatchObject({ status: 200 }),
  );
  // A cookie with no session: the page gives 200, and redirects in the
  // stream.
  await context.addCookies(
    cookies.map((c) =>
      c.name.includes("session_token") ? { ...c, value: "gone.gone" } : c,
    ),
  );
  await page.goto(listUrl);
  await expect(page).toHaveURL("/sign-in");
  await holds(
    () => cachedPage(page, listUrl),
    (cached) => {
      expect(cached).toMatchObject({
        status: 200,
        type: "basic",
        redirected: false,
      });
      expect(cached?.body).not.toContain("NEXT_REDIRECT");
    },
  );

  // Offline, the cached page opens the list.
  await context.setOffline(true);
  await page.goto(listUrl);
  await expect(heading).toBeVisible();
  await context.setOffline(false);
});

test("the worker does not cache the consent page or the OAuth metadata (#117)", async ({
  page,
  request,
  baseURL,
}) => {
  await signIn(page);
  await controlled(page);
  const { name, clientId } = await registerClient(request);
  await page.goto(authorizePath(clientId, baseURL!).path);
  await expect(page).toHaveURL(/\/oauth\/consent\?/);
  const heading = page.getByRole("heading", {
    name: copy.consent.heading(name),
  });
  await expect(heading).toBeVisible();
  await page.reload();
  await expect(heading).toBeVisible();
  await page.goto("/.well-known/oauth-authorization-server");
  await page.goto("/");
  await expect(listIndex(page)).toBeVisible();
  // The worker writes the cache after the response. The pages of before
  // were written before this one.
  await expect
    .poll(async () =>
      (await deviceState(page)).pages.map((url) => new URL(url).pathname),
    )
    .toContain("/");

  const paths = (await deviceState(page)).pages.map(
    (url) => new URL(url).pathname,
  );
  expect(paths).toContain("/");
  expect(paths).not.toContain("/oauth/consent");
  expect(paths).not.toContain("/.well-known/oauth-authorization-server");
});
