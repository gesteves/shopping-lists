import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  anyCount,
  escapeRegExp,
  fakePushBrowser,
  removeFakeSubscription,
  pushLists,
  saveFakeSubscription,
  switchControl,
  userMenu,
  gotoReady,
  reloadReady,
  settingsTab,
  openNewList,
  itemAction,
  dialog,
} from "./helpers";

/** A device with a fake push endpoint, saved through the API. */
async function fakeDevice(page: Page) {
  const label = `Test device ${randomUUID().slice(0, 8)}`;
  const res = await page.request.post("/api/push/subscriptions", {
    data: {
      // Refused at once, with no DNS lookup. A lookup that hangs blocks the
      // Node thread pool and slows the whole server. The server accepts a
      // loopback endpoint only with the auth stub (e2e).
      endpoint: `https://127.0.0.1:1/push/${randomUUID()}`,
      keys: {
        // A valid P-256 public key and auth secret, so web-push can encrypt.
        p256dh:
          "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
        auth: "tBHItJI5svbpez7KI4CCXg",
      },
      deviceLabel: label,
    },
  });
  expect(res.status()).toBe(201);
  return label;
}

// The push routes need a session: e2e/auth.spec.ts.

test("turn a device off and on, send a test, and remove it", async ({
  page,
}) => {
  const label = await fakeDevice(page);
  await gotoReady(page, "/");
  await userMenu(page, copy.header.settings);
  await expect(
    page.getByRole("heading", { name: copy.settings.title }),
  ).toBeVisible();
  await settingsTab(page, "notifications");
  // The hash keeps the tab after a reload.
  await expect(page).toHaveURL(/\/settings#notifications$/);

  const toggleName = copy.settings.deviceSwitch(label);
  const toggle = page.getByRole("switch", { name: toggleName });
  await expect(toggle).toBeChecked();
  // The switch changes at the click, before the server saves. Wait for the
  // save: a reload stops the request.
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === "PATCH" &&
      r.url().includes("/api/push/subscriptions/") &&
      r.ok(),
  );
  await switchControl(page, toggleName).click();
  await expect(toggle).not.toBeChecked();
  await saved;
  await reloadReady(page);
  await expect(toggle).not.toBeChecked();
  await switchControl(page, toggleName).click();
  await expect(toggle).toBeChecked();

  // The fake endpoint refuses, so the push does not arrive.
  await page.getByRole("button", { name: copy.settings.sendTest }).click();
  await expect(
    page.locator("wa-toast-item").filter({
      hasText: new RegExp(
        `${anyCount(copy.settings.testSent).source}|${escapeRegExp(copy.settings.testUndelivered)}`,
      ),
    }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: copy.settings.removeDevice(label) })
    .click();
  await expect(toggle).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: copy.settings.devices }),
  ).toBeVisible();
  await expect(toggle).toHaveCount(0);
});

/** The response to a mute change, after the server saves it. */
function savedMute(page: Page) {
  return page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      r.url().endsWith("/api/push/mutes") &&
      r.ok(),
  );
}

// Desktop only: WebKit has no PushManager here, thus the list switch is
// disabled. The browser does not change the mutes.
test("mute and unmute a list", { tag: "@once" }, async ({ page }) => {
  // The list switch shows this device (#98): a subscribed browser.
  const endpoint = await fakePushBrowser(page, { subscribed: true });
  await saveFakeSubscription(page, endpoint, "Mute test device");
  const name = `Mute ${randomUUID().slice(0, 8)}`;
  await pushLists(page.request, [{ name }]);
  await gotoReady(page, "/settings#notifications");
  const toggleName = copy.settings.listSwitch(name);
  const toggle = page.getByRole("switch", { name: toggleName });
  await expect(toggle).toBeChecked();
  // The switch changes at the click, before the server saves. Wait for the
  // save: a reload stops the request.
  let saved = savedMute(page);
  await switchControl(page, toggleName).click();
  await expect(toggle).not.toBeChecked();
  await saved;
  await reloadReady(page);
  await expect(toggle).not.toBeChecked();
  saved = savedMute(page);
  await switchControl(page, toggleName).click();
  await expect(toggle).toBeChecked();
  await saved;
  await page.reload();
  await expect(toggle).toBeChecked();

  await removeFakeSubscription(page, endpoint);
});

/**
 * Hold each GET of the mutes until the returned function runs (#136). It
 * wraps fetch in the page, thus it works with the service worker too. A new
 * page holds them again.
 */
async function holdMutes(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { releaseMutes?: () => void };
    const released = new Promise<void>((resolve) => {
      w.releaseMutes = resolve;
    });
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url =
        input instanceof Request ? input.url : new URL(input, location.href);
      const get = (init?.method ?? "GET") === "GET";
      if (get && new URL(url).pathname === "/api/push/mutes") await released;
      return original(input, init);
    };
  });
  return () =>
    page.evaluate(() =>
      (window as unknown as { releaseMutes: () => void }).releaseMutes(),
    );
}

test(
  "Settings: the list switches show at once, disabled until the mutes load (#136)",
  { tag: "@once" },
  async ({ page }) => {
    const release = await holdMutes(page);
    const name = `Held ${randomUUID().slice(0, 8)}`;
    await pushLists(page.request, [{ name }]);
    await gotoReady(page, "/");
    await userMenu(page, copy.header.settings);
    await settingsTab(page, "notifications");
    const toggle = page.getByRole("switch", {
      name: copy.settings.listSwitch(name),
    });
    await expect(toggle).toBeDisabled();
    await expect(toggle).not.toBeChecked();
    await release();
    await expect(toggle).toBeEnabled();
    await expect(toggle).toBeChecked();
  },
);

/** Set the display name through the API (#212). "" goes back to Google. */
async function setDisplayName(page: Page, displayName: string) {
  const res = await page.request.put("/api/profile", {
    data: { displayName },
  });
  expect(res.ok()).toBe(true);
}

test("set a display name, and clear it (#212)", async ({
  page,
  signedInPage,
}) => {
  const listName = `Names ${randomUUID().slice(0, 8)}`;
  const id = await openNewList(page, listName, ["Milk"]);
  const haley = await signedInPage("haley");
  await gotoReady(haley, `/lists/${id}`);
  try {
    await gotoReady(page, "/settings");
    const general = page.getByRole("tabpanel", {
      name: copy.settings.tabs.general,
    });
    const field = general.getByRole("textbox", {
      name: copy.settings.displayName,
    });
    const save = general.getByRole("button", { name: copy.common.save });
    // The default is the Google first name.
    await expect(field).toHaveValue("Emily");
    await expect(
      general.getByText(copy.settings.displayNameHint("Emily")),
    ).toBeVisible();

    await field.fill("Em");
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().endsWith("/api/profile") &&
        r.ok(),
    );
    await save.click();
    await saved;
    await expect(
      page.locator("wa-toast-item", {
        hasText: copy.settings.displayNameSaved,
      }),
    ).toBeVisible();
    // The header shows the new name.
    await expect(
      page.getByRole("button", { name: copy.header.menu("Em"), exact: true }),
    ).toBeVisible();
    await reloadReady(page);
    await expect(field).toHaveValue("Em");

    // The other person sees it at once, with no reload.
    await itemAction(haley, "Milk", copy.item.edit);
    const sheet = dialog(haley, copy.itemSheet.title);
    await expect(
      sheet.getByText(
        new RegExp(`^${escapeRegExp(copy.item.added("Em", ""))}`),
      ),
    ).toBeVisible();

    // An empty name goes back to the Google name.
    await field.fill("");
    const cleared = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        r.url().endsWith("/api/profile") &&
        r.ok(),
    );
    await save.click();
    await cleared;
    await expect(field).toHaveValue("Emily");
    await expect(
      page.getByRole("button", {
        name: copy.header.menu("Emily"),
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    // The other tests of the worker use the same users.
    await setDisplayName(page, "");
  }
});

test.describe("errors", () => {
  // page.route does not see the requests that go through a service worker.
  test.use({ serviceWorkers: "block" });

  test(
    "a switch goes back after an error, with a toast (#104)",
    { tag: "@once" },
    async ({ page }) => {
      const endpoint = `https://127.0.0.1:1/push/${randomUUID()}`;
      const label = `Error device ${randomUUID().slice(0, 8)}`;
      await saveFakeSubscription(page, endpoint, label);
      const name = `Errors ${randomUUID().slice(0, 8)}`;
      await pushLists(page.request, [{ name }]);
      try {
        await page.route("**/api/push/subscriptions/*", (route) =>
          route.fulfill({ status: 500 }),
        );
        await page.route("**/api/push/mutes", (route) =>
          route.request().method() === "PUT"
            ? route.fulfill({ status: 500 })
            : route.fallback(),
        );
        await gotoReady(page, "/settings#notifications");

        const deviceName = copy.settings.deviceSwitch(label);
        const device = page.getByRole("switch", { name: deviceName });
        await expect(device).toBeChecked();
        await switchControl(page, deviceName).click();
        await expect(
          page.locator("wa-toast-item", {
            hasText: copy.settings.deviceFailed,
          }),
        ).toBeVisible();
        await expect(device).toBeChecked();

        await page
          .getByRole("button", { name: copy.settings.removeDevice(label) })
          .click();
        await expect(
          page.locator("wa-toast-item", {
            hasText: copy.settings.removeFailed,
          }),
        ).toBeVisible();
        await expect(device).toBeVisible();

        const listName = copy.settings.listSwitch(name);
        const list = page.getByRole("switch", { name: listName });
        await expect(list).toBeChecked();
        await switchControl(page, listName).click();
        await expect(
          page.locator("wa-toast-item", {
            hasText: copy.list.notificationsFailed,
          }),
        ).toBeVisible();
        await expect(list).toBeChecked();
      } finally {
        await page.unrouteAll();
        await removeFakeSubscription(page, endpoint);
      }
    },
  );
});

test("this device: Safari on iPhone asks for the Home Screen app", async ({
  page,
  context,
}, testInfo) => {
  if (testInfo.project.name !== "mobile") {
    await context.grantPermissions(["notifications"]);
  }
  await page.goto("/settings#notifications");
  const section = page.getByRole("region", { name: copy.settings.thisDevice });
  if (testInfo.project.name === "mobile") {
    await expect(section).toContainText(copy.settings.pushNeedsInstall);
  } else {
    // Headless Chromium can keep notifications blocked. Both states are
    // right here; the iPhone message is not.
    await expect(
      section
        .getByRole("button", { name: copy.settings.enablePush })
        .or(section.getByText(copy.settings.pushBlocked)),
    ).toBeVisible();
    await expect(section).not.toContainText(copy.settings.pushNeedsInstall);
  }
});

test(
  "the connector URL shows, and the copy button copies it",
  { tag: "@once" },
  async ({ page, baseURL }) => {
    // Keep the copied text in the page. The real clipboard needs a permission
    // that WebKit does not give to tests.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            (window as unknown as { copied: string }).copied = text;
          },
        },
      });
    });
    await gotoReady(page, "/settings#apps");
    const url = `${baseURL}/mcp`;
    await expect(
      page.getByRole("textbox", { name: copy.settings.connectorUrl }),
    ).toHaveValue(url);
    await page.getByRole("button", { name: copy.settings.copyUrl }).click();
    // The toaster also puts the text in a live region, thus find the toast.
    await expect(
      page.locator("wa-toast-item").filter({ hasText: copy.settings.copied }),
    ).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as { copied?: string }).copied))
      .toBe(url);
  },
);

test.describe("display name errors", () => {
  // page.route does not see the requests that go through a service worker.
  test.use({ serviceWorkers: "block" });

  test(
    "a failed save keeps the value, with a toast (#212)",
    { tag: "@once" },
    async ({ page }) => {
      await page.route("**/api/profile", (route) =>
        route.fulfill({ status: 500 }),
      );
      await gotoReady(page, "/settings");
      const field = page.getByRole("textbox", {
        name: copy.settings.displayName,
      });
      await field.fill("Em");
      await page
        .getByRole("tabpanel", { name: copy.settings.tabs.general })
        .getByRole("button", { name: copy.common.save })
        .click();
      await expect(
        page.locator("wa-toast-item", {
          hasText: copy.settings.displayNameFailed,
        }),
      ).toBeVisible();
      await expect(field).toHaveValue("Em");
      await expect(
        page.getByRole("button", {
          name: copy.header.menu("Emily"),
          exact: true,
        }),
      ).toBeVisible();
    },
  );
});
