import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { showerLifetimeMs } from "../src/client/emoji-shower";
import {
  gotoReady,
  openNewList,
  pushOps,
  reloadReady,
  synced,
} from "./helpers";

// The emoji shower when a check makes the list complete (#241). The shower
// starts in the render that shows the check. Thus, when the last item shows
// as checked, a shower that is not there will not come.

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

function shower(page: Page) {
  return page.getByTestId("emoji-shower");
}

async function check(page: Page, name: string) {
  await item(page, name).click();
  await expect(item(page, name)).toHaveAttribute("aria-checked", "true");
}

test("a check of the last item shows the shower", async ({ page }) => {
  await openNewList(page, `Shower ${randomUUID().slice(0, 8)}`, [
    "Milk",
    "Eggs",
  ]);

  await check(page, "Milk");
  await expect(shower(page)).toHaveCount(0);

  await check(page, "Eggs");
  await expect(shower(page)).toBeVisible();
  await expect(shower(page)).toHaveAttribute("aria-hidden", "true");
  const emoji = await shower(page).locator("span").allTextContents();
  expect(emoji.length).toBeGreaterThan(0);
  for (const e of emoji) expect(copy.list.doneEmoji).toContain(e);

  // Taps go through the shower.
  await item(page, "Eggs").click();
  await expect(item(page, "Eggs")).toHaveAttribute("aria-checked", "false");

  // It goes away when the last emoji has fallen.
  await expect(shower(page)).toHaveCount(0, {
    timeout: showerLifetimeMs() + 5_000,
  });
});

test("a list that opens complete shows no shower", async ({ page }) => {
  await openNewList(page, `Shower done ${randomUUID().slice(0, 8)}`, ["Milk"]);
  await check(page, "Milk");
  await expect(shower(page)).toBeVisible();
  await synced(page);

  await reloadReady(page);
  await expect(item(page, "Milk")).toHaveAttribute("aria-checked", "true");
  await expect(shower(page)).toHaveCount(0);
});

test("a check on another device shows the shower", async ({ page }) => {
  const listId = randomUUID();
  const itemId = randomUUID();
  await pushOps(page.request, [
    { type: "createList", args: { listId, name: "Shower sync" } },
    { type: "addItem", args: { itemId, listId, name: "Bread" } },
  ]);
  await gotoReady(page, `/lists/${listId}`);
  await expect(item(page, "Bread")).toHaveAttribute("aria-checked", "false");

  await pushOps(page.request, [{ type: "check", args: { itemId } }]);
  await expect(item(page, "Bread")).toHaveAttribute("aria-checked", "true");
  await expect(shower(page)).toBeVisible();
});

test("no shower with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openNewList(page, `Shower still ${randomUUID().slice(0, 8)}`, ["Milk"]);
  await check(page, "Milk");
  await expect(shower(page)).toHaveCount(0);
});
