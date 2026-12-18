// The accessibility pass (#20): an axe scan of each main screen, in light
// and dark, on each project (phone and desktop). Also the reduced motion
// setting, and the "Keep screen on" toggle (the logic:
// src/client/wake-lock.test.ts).
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  dialog,
  escapeRegExp,
  gotoReady,
  itemAction,
  listIndex,
  openList,
  openNewList,
  pushLists,
  scanSchemes,
  settingsTab,
  switchControl,
  synced,
  userMenu,
} from "./helpers";

test("the main screens pass axe in light and dark", async ({ page }) => {
  test.setTimeout(120_000);
  const name = `A11y ${randomUUID().slice(0, 8)}`;
  // A second list: the Move and Copy dialogs need one.
  await pushLists(page.request, [
    { name: `A11y other ${randomUUID().slice(0, 8)}` },
    { name, items: ["Milk", "Eggs"] },
  ]);
  await gotoReady(page, "/");
  await expect(listIndex(page).getByRole("link", { name })).toBeVisible();
  await scanSchemes(page, "home");

  await openList(page, name);
  await page.getByRole("checkbox", { name: /^Eggs\b/ }).click();
  await synced(page);
  await scanSchemes(page, "list");

  await itemAction(page, "Milk", copy.item.edit);
  await expect(
    page.getByLabel(copy.itemSheet.name, { exact: true }),
  ).toBeVisible();
  // A URL (#140): the later scans have the link on the row, and Visit
  // page in the item menu.
  await page
    .getByLabel(copy.itemSheet.url, { exact: true })
    .fill("shop.example.com/milk");
  await scanSchemes(page, "item sheet");
  await page.getByRole("button", { name: copy.common.save }).click();
  await expect(page.getByRole("checkbox", { name: /^Milk\b/ })).toContainText(
    "shop.example.com",
  );

  await page.getByRole("button", { name: copy.list.actions }).click();
  await expect(
    page.getByRole("menuitem", { name: copy.common.rename }),
  ).toBeVisible();
  await scanSchemes(page, "list menu");
  await page.keyboard.press("Escape");

  // The item menu, the out-of-stock badge and toast, and the dialogs
  // (#131).
  await page
    .getByRole("button", { name: copy.item.more("Milk"), exact: true })
    .click();
  await expect(
    page.getByRole("menuitem", { name: copy.item.markOutOfStock }),
  ).toBeVisible();
  await scanSchemes(page, "item menu");
  await page.getByRole("menuitem", { name: copy.item.markOutOfStock }).click();
  await expect(page.getByRole("checkbox", { name: /^Milk\b/ })).toContainText(
    copy.item.outOfStock,
  );
  await expect(
    page.locator("wa-toast-item", {
      hasText: copy.item.markedOutOfStock("Milk"),
    }),
  ).toBeVisible();
  await scanSchemes(page, "out of stock");
  for (const [action, title] of [
    [copy.item.move, copy.item.moveTitle("Milk")],
    [copy.item.copy, copy.item.copyTitle("Milk")],
  ] as const) {
    await itemAction(page, "Milk", action);
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await scanSchemes(page, `${action} dialog`);
    // The open select of the lists (#134).
    await page.getByRole("combobox", { name: copy.item.targets }).click();
    await expect(dialog(page, title).getByRole("option").first()).toBeVisible();
    await scanSchemes(page, `${action} select`);
    // The first Escape closes the select, the second the dialog.
    await page.keyboard.press("Escape");
    await expect(dialog(page, title).getByRole("option").first()).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: title })).toBeHidden();
  }

  await gotoReady(page, "/settings");
  await expect(
    page.getByRole("heading", { name: copy.settings.title }),
  ).toBeVisible();
  await scanSchemes(page, "settings");
  // Each tab (#210). Emily is an admin.
  for (const tab of ["notifications", "apps", "admin"] as const) {
    await settingsTab(page, tab);
    await scanSchemes(page, `settings, ${tab}`);
  }

  await page.goto("/~offline");
  await scanSchemes(page, "offline");
});

test("the item sheet opens at once with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openNewList(page, `Motion ${randomUUID().slice(0, 8)}`, ["Milk"]);
  await itemAction(page, "Milk", copy.item.edit);
  // The sheet opens after the item menu closes (#131): wait for it.
  await expect(
    page.getByLabel(copy.itemSheet.name, { exact: true }),
  ).toBeVisible();
  // No transition: the sheet runs no animations. The items of the menu
  // have a short hover transition: they do not count.
  const running = await page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            !(
              (a.effect as KeyframeEffect | null)?.target as Element | null
            )?.closest("wa-dropdown"),
        ).length,
  );
  expect(running).toBe(0);
});

/** A fake Wake Lock API: headless browsers have none. Gives the lock count. */
async function fakeWakeLock(page: Page) {
  await page.addInitScript(() => {
    const state = { held: 0, requests: 0 };
    (window as unknown as { __wake: typeof state }).__wake = state;
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        async request() {
          state.requests++;
          state.held++;
          const listeners: (() => void)[] = [];
          const sentinel = {
            released: false,
            async release() {
              if (sentinel.released) return;
              sentinel.released = true;
              state.held--;
              listeners.forEach((l) => l());
            },
            addEventListener: (_: string, l: () => void) => listeners.push(l),
          };
          return sentinel;
        },
      },
    });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { __wake: { held: number } }).__wake.held,
    );
}

test("Keep screen on holds the wake lock, is remembered, and is on the list page too", async ({
  page,
}) => {
  const wake = await fakeWakeLock(page);
  const name = `Screen ${randomUUID().slice(0, 8)}`;
  const [id] = await pushLists(page.request, [{ name }]);

  await gotoReady(page, "/settings");
  const setting = page.getByRole("switch", {
    name: copy.settings.keepScreenOn,
  });
  // The control itself: the middle of the host is the hint text.
  const screenSwitch = switchControl(page, copy.settings.keepScreenOn).locator(
    '[part~="control"]',
  );
  await expect(setting).not.toBeChecked();
  await screenSwitch.click();
  await expect(setting).toBeChecked();
  await expect.poll(wake).toBe(1);

  // The lock stays on other pages, and after a reload (kept on the device).
  await page.goto("/");
  await expect.poll(wake).toBe(1);
  await gotoReady(page, "/settings");
  await expect(setting).toBeChecked();
  await expect.poll(wake).toBe(1);

  // The list page has the same setting. Turn it off there.
  await gotoReady(page, `/lists/${id}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(setting).toBeChecked();
  await screenSwitch.click();
  await expect(setting).not.toBeChecked();
  await expect.poll(wake).toBe(0);

  // Settings shows the change. Wait for the page: the hidden list page
  // keeps its switch in the DOM. Turn it on there.
  await userMenu(page, copy.header.settings);
  await expect(
    page.getByRole("heading", { level: 1, name: copy.settings.title }),
  ).toBeVisible();
  await expect(setting).not.toBeChecked();
  await screenSwitch.click();
  await expect(setting).toBeChecked();
  await expect.poll(wake).toBe(1);

  // Back on the list page, the switch shows the change.
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(setting).toBeChecked();
});

test("Keep screen on is disabled until its state is known, and without the Wake Lock API (#136)", async ({
  page,
  signedInPage,
}) => {
  const wake = await fakeWakeLock(page);
  await page.addInitScript(() => localStorage.setItem("keep-screen-on", "1"));
  const name = `Wake ${randomUUID().slice(0, 8)}`;
  await pushLists(page.request, [{ name }]);
  // The server does not know the browser: its HTML has the switch, disabled.
  const html = await (await page.request.get("/settings")).text();
  expect(html).toMatch(
    new RegExp(
      `<wa-switch[^>]*\\bdisabled\\b[^>]*>${escapeRegExp(copy.settings.keepScreenOn)}<`,
    ),
  );

  // After hydration: enabled, and on (the saved setting).
  await page.goto("/settings");
  const setting = (p: Page) =>
    p.getByRole("switch", { name: copy.settings.keepScreenOn });
  await expect(setting(page)).toBeEnabled();
  await expect(setting(page)).toBeChecked();
  await expect.poll(wake).toBe(1);

  // The list page knows the state at its first render.
  await gotoReady(page, "/");
  await openList(page, name);
  await expect(setting(page)).toBeEnabled();
  await expect(setting(page)).toBeChecked();

  // A browser with no Wake Lock API: disabled, and the hint tells why.
  const other = await signedInPage("emily");
  await other.addInitScript(() => {
    Object.defineProperty(navigator, "wakeLock", { value: undefined });
  });
  await other.goto("/settings");
  await expect(
    other.getByText(copy.settings.keepScreenOnUnsupported),
  ).toBeVisible();
  await expect(setting(other)).toBeDisabled();
  await expect(setting(other)).not.toBeChecked();

  await gotoReady(other, "/");
  await openList(other, name);
  await expect(switchControl(other, copy.settings.keepScreenOn)).toBeVisible();
  await expect(setting(other)).toBeDisabled();
});

test("Keep screen on goes off with no toast when the browser refuses the lock", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: () =>
          Promise.reject(new DOMException("Refused", "NotAllowedError")),
      },
    });
  });
  const setting = page.getByRole("switch", {
    name: copy.settings.keepScreenOn,
  });
  const saved = () =>
    page.evaluate(() => localStorage.getItem("keep-screen-on"));

  // A tap on the switch: it goes off again, and the setting is not kept.
  await gotoReady(page, "/settings");
  await expect(setting).toBeEnabled();
  await switchControl(page, copy.settings.keepScreenOn)
    .locator('[part~="control"]')
    .click();
  await expect(setting).not.toBeChecked();
  expect(await saved()).toBeNull();

  // A saved setting that the browser refuses at load: the switch is off.
  await page.evaluate(() => localStorage.setItem("keep-screen-on", "1"));
  await page.reload();
  await expect(setting).toBeEnabled();
  await expect(setting).not.toBeChecked();
  await expect.poll(saved).toBeNull();
  await expect(page.locator("wa-toast-item")).toHaveCount(0);
});
