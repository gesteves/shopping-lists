import { randomUUID } from "node:crypto";
import { expect, test, USERS, type Page } from "./fixtures";
import { copy } from "../src/copy";
import type { InboxResponse } from "../src/shared/inbox";
import {
  dialog,
  escapeRegExp,
  gotoReady,
  pushLists,
  pushOps,
  scanSchemes,
} from "./helpers";

// Ask the other person to add items (#224). The notifier sends a request at
// its next tick (each 10 s), with no quiet time.

/** The names of the other people, as Emily's menu shows them. */
const HALEY = [USERS.haley.name];

function uniqueName(prefix: string) {
  return `${prefix} ${randomUUID().slice(0, 6)}`;
}

async function openAsk(page: Page) {
  await page.getByRole("button", { name: copy.list.actions }).click();
  await page
    .getByRole("menuitem", { name: copy.ask.menu, exact: true })
    .click();
  const ask = dialog(page, copy.ask.title(HALEY));
  await expect(
    ask.getByRole("combobox", { name: copy.ask.lists }),
  ).toBeVisible();
  return ask;
}

/**
 * Open the select of the dialog. In a multiple select, the tags cover the
 * combobox: tap the expand icon, as a person can.
 */
async function openSelect(ask: ReturnType<typeof dialog>) {
  await ask.locator('wa-select [part~="expand-icon"]').click();
  await expect(ask.getByRole("listbox")).toBeVisible();
}

/** The value of the select of the dialog, in order. */
function selectedLists(ask: ReturnType<typeof dialog>) {
  return ask
    .locator("wa-select")
    .evaluate((el) => [...(el as unknown as { value: string[] }).value].sort());
}

test("asks Haley to add items to two shared lists", async ({
  page,
  signedInPage,
}) => {
  // Two users, and a wait for the notifier.
  test.setTimeout(60_000);
  const costcoName = uniqueName("Costco");
  const targetName = uniqueName("Target");
  const giftsName = uniqueName("Gifts");
  const [costco, target] = await pushLists(page.request, [
    { name: costcoName },
    { name: targetName },
  ]);
  const gifts = randomUUID();
  await pushOps(page.request, [
    {
      type: "createList",
      args: { listId: gifts, name: giftsName, private: true },
    },
  ]);

  // A private list has no one to ask.
  await gotoReady(page, `/lists/${gifts}`);
  await page.getByRole("button", { name: copy.list.actions }).click();
  await expect(page.getByRole("menuitem", { name: copy.ask.menu })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");

  await gotoReady(page, `/lists/${costco}`);
  const ask = await openAsk(page);
  // The current list is selected at the start.
  await expect.poll(() => selectedLists(ask)).toEqual([costco]);
  await scanSchemes(page, "ask dialog");

  await openSelect(ask);
  await expect(ask.getByRole("option", { name: giftsName })).toHaveCount(0);
  await ask.getByRole("option", { name: targetName, exact: true }).click();
  await expect.poll(() => selectedLists(ask)).toEqual([costco, target].sort());
  // A multiple select stays open: tap outside it, as a person does.
  await ask
    .getByRole("heading", { name: copy.ask.title(HALEY), exact: true })
    .click();
  await expect(ask.getByRole("listbox")).toBeHidden();
  await ask.getByRole("button", { name: copy.ask.send, exact: true }).click();
  await expect(ask).toBeHidden();
  // Find the toast item: the live region of the toasts has the same text
  // for a short time.
  await expect(
    page.locator("wa-toast-item", {
      hasText: copy.ask.sent(HALEY, [costcoName, targetName]),
    }),
  ).toBeVisible();

  // Haley gets one entry for the two lists.
  const haley = await signedInPage("haley");
  const body = copy.push.ask.toReader(USERS.emily.name, [
    costcoName,
    targetName,
  ]);
  await expect
    .poll(
      async () => {
        const res = await haley.request.get("/api/inbox");
        const inbox = (await res.json()) as InboxResponse;
        return inbox.entries.filter((e) => e.body === body).map((e) => e.url);
      },
      { timeout: 20_000 },
    )
    .toEqual(["/"]);

  // Within the cooldown, this device shows the two lists as asked.
  const again = await openAsk(page);
  await expect.poll(() => selectedLists(again)).toEqual([]);
  await expect(
    again.getByRole("button", { name: copy.ask.send, exact: true }),
  ).toBeDisabled();
  await openSelect(again);
  for (const name of [costcoName, targetName]) {
    await expect(
      again.getByRole("option", {
        name: new RegExp(
          `^${escapeRegExp(name)}.*${escapeRegExp(copy.ask.askedRecently)}`,
        ),
      }),
    ).toBeDisabled();
  }
});
