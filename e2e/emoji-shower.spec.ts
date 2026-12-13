import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { showerLifetimeMs } from "../src/client/emoji-shower";
import {
  gotoReady,
  openNewList,
  pushOps,
  reloadReady,
  switchControl,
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
  // It draws on a canvas. The unit tests check which emoji it uses.
  expect(
    Number(await shower(page).getAttribute("data-particles")),
  ).toBeGreaterThan(0);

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

test("the Emoji shower setting is for all the devices of the user", async ({
  page,
  signedInPage,
}) => {
  // The server keeps the setting, and the tests of this worker share it:
  // turn it on again at the end, also after a failure.
  try {
    await gotoReady(page, "/settings");
    const setting = (p: Page) =>
      p.getByRole("switch", { name: copy.settings.emojiShower });
    // The control itself: the middle of the host is the hint text.
    const control = (p: Page) =>
      switchControl(p, copy.settings.emojiShower).locator('[part~="control"]');
    await expect(setting(page)).toBeChecked();
    await control(page).click();
    await expect(setting(page)).not.toBeChecked();

    // It stays off after a reload.
    await reloadReady(page);
    await expect(setting(page)).not.toBeChecked();

    // Another device of the same user: off there too.
    const other = await signedInPage("emily");
    await gotoReady(other, "/settings");
    await expect(setting(other)).not.toBeChecked();
    await openNewList(other, `Shower off ${randomUUID().slice(0, 8)}`, [
      "Milk",
    ]);
    await check(other, "Milk");
    await expect(shower(other)).toHaveCount(0);

    // Another user still gets the shower.
    const haley = await signedInPage("haley");
    await openNewList(haley, `Shower Haley ${randomUUID().slice(0, 8)}`, [
      "Bread",
    ]);
    await check(haley, "Bread");
    await expect(shower(haley)).toBeVisible();

    // On again: the shower comes back.
    await control(page).click();
    await expect(setting(page)).toBeChecked();
    await openNewList(page, `Shower on ${randomUUID().slice(0, 8)}`, ["Eggs"]);
    await check(page, "Eggs");
    await expect(shower(page)).toBeVisible();
  } finally {
    await page.request.put("/api/preferences", {
      data: { emojiShower: true },
    });
  }
});

test("a failed save of the Emoji shower setting shows a toast", async ({
  page,
}) => {
  await gotoReady(page, "/settings");
  await page.route("**/api/preferences", (route) =>
    route.fulfill({ status: 500 }),
  );
  const setting = page.getByRole("switch", { name: copy.settings.emojiShower });
  await expect(setting).toBeChecked();
  await switchControl(page, copy.settings.emojiShower)
    .locator('[part~="control"]')
    .click();
  // Scope to the toast: for 1 s, wa-toast also puts the text in a hidden
  // live region, thus getByText found two elements.
  await expect(
    page.locator("wa-toast-item", {
      hasText: copy.settings.emojiShowerFailed(false),
    }),
  ).toBeVisible();
  // The switch shows the saved value again.
  await expect(setting).toBeChecked();
});
