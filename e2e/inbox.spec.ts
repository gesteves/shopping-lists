import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { expect, test, USERS, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { gotoReady, pushLists, scanSchemes } from "./helpers";

// The bell in the header (#214). The notifier writes the entries after a
// quiet time of 60 s, thus the tests put them in the database themselves.

/** The ID of a user of the stub, from its email. */
function userId(databasePath: string, email: string): string {
  const db = new Database(databasePath, { readonly: true });
  try {
    return (
      db.prepare("SELECT id FROM users WHERE email = ?").get(email) as {
        id: string;
      }
    ).id;
  } finally {
    db.close();
  }
}

/** Add inbox entries for Emily, from Haley. */
function addEntries(
  databasePath: string,
  entries: { title: string; body: string; url?: string; muted?: boolean }[],
) {
  const emily = userId(databasePath, USERS.emily.email);
  const haley = userId(databasePath, USERS.haley.email);
  const db = new Database(databasePath);
  try {
    const insert = db.prepare(
      `INSERT INTO inbox_entries
         (user_id, actor_id, via, title, body, url, list_ids, muted)
       VALUES (?, ?, 'app', ?, ?, ?, '[]', ?)`,
    );
    for (const e of entries) {
      insert.run(emily, haley, e.title, e.body, e.url ?? "/", e.muted ? 1 : 0);
    }
  } finally {
    db.close();
  }
}

/** Mark all the entries of the page user as read, on the server. */
async function readAll(page: Page) {
  const res = await page.request.post("/api/inbox/read", {
    data: { lastId: Number.MAX_SAFE_INTEGER },
  });
  expect(res.status()).toBe(204);
}

function bell(page: Page) {
  return page.locator("#inbox-trigger");
}

/** The bell icon: a solid `bell-on` when there are unread entries (#220). */
function bellIcon(page: Page) {
  return page.locator("#inbox-trigger wa-icon");
}

function panel(page: Page) {
  return page.locator("wa-popover.inbox-popover");
}

test("the bell shows the unread entries, and an open reads them on all devices", async ({
  page,
  context,
  databasePath,
}) => {
  await readAll(page);
  const tag = randomUUID().slice(0, 8);
  addEntries(databasePath, [
    { title: `Muted ${tag}`, body: `Haley added tea (${tag}).`, muted: true },
    { title: `Costco ${tag}`, body: `Haley added eggs (${tag}).` },
  ]);

  await gotoReady(page, "/");
  // The muted entry does not count.
  await expect(bellIcon(page)).toHaveAttribute("name", "bell-on");
  await expect(bellIcon(page)).toHaveAttribute("variant", "solid");
  // The build writes the solid icon (#220).
  expect((await page.request.get("/icons/solid/bell-on.svg")).status()).toBe(
    200,
  );
  await expect(
    bell(page).getByRole("img", { name: copy.inbox.open(1) }),
  ).toBeAttached();

  const other = await context.newPage();
  await gotoReady(other, "/");
  await expect(bellIcon(other)).toHaveAttribute("name", "bell-on");

  await bell(page).click();
  await expect(
    panel(page).getByText(`Haley added eggs (${tag}).`),
  ).toBeVisible();
  await expect(
    panel(page).getByText(`Haley added tea (${tag}).`),
  ).toBeVisible();
  await expect(
    panel(page).getByRole("img", { name: copy.inbox.muted }),
  ).toBeVisible();
  // The bell changes at once, and the new entry keeps its dot while open.
  await expect(bellIcon(page)).toHaveAttribute("name", "bell");
  await expect(bellIcon(page)).toHaveAttribute("variant", "regular");
  await expect(
    panel(page)
      .getByRole("link")
      .filter({ hasText: `Costco ${tag}` })
      .getByText(copy.inbox.unread),
  ).toBeAttached();
  // A muted entry is never new.
  await expect(
    panel(page)
      .getByRole("link")
      .filter({ hasText: `Muted ${tag}` })
      .getByText(copy.inbox.unread),
  ).toHaveCount(0);

  // The other device gets the read through the SSE stream.
  await expect(bellIcon(other)).toHaveAttribute("name", "bell");
  await other.close();

  await scanSchemes(page, "inbox panel");
});

test("an entry opens its list", async ({ page, databasePath }) => {
  const tag = randomUUID().slice(0, 8);
  const [listId] = await pushLists(page.request, [{ name: `Inbox ${tag}` }]);
  addEntries(databasePath, [
    {
      title: `Inbox ${tag}`,
      body: `Haley added milk (${tag}).`,
      url: `/lists/${listId}`,
    },
  ]);
  await gotoReady(page, "/");
  await bell(page).click();
  await panel(page).getByText(`Haley added milk (${tag}).`).click();
  await expect(page).toHaveURL(`/lists/${listId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: `Inbox ${tag}` }),
  ).toBeVisible();
  // The link closes the panel.
  await expect(
    panel(page).getByText(`Haley added milk (${tag}).`),
  ).toBeHidden();
});

test(
  "the inbox API gives only the entries of the user",
  { tag: "@once" },
  async ({ page, signedInPage, databasePath }) => {
    const tag = randomUUID().slice(0, 8);
    addEntries(databasePath, [
      { title: "Private", body: `Only Emily (${tag}).` },
    ]);
    const mine = await (await page.request.get("/api/inbox")).json();
    expect(mine.entries[0].body).toBe(`Only Emily (${tag}).`);
    const haley = await signedInPage("haley");
    const theirs = await (await haley.request.get("/api/inbox")).json();
    expect(
      theirs.entries.some((e: { body: string }) => e.body.includes(tag)),
    ).toBe(false);
    expect((await page.request.get("/api/inbox?limit=0")).status()).toBe(400);
    expect((await page.request.get("/api/inbox?before=x")).status()).toBe(400);
  },
);
