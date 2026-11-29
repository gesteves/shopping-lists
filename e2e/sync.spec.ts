import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { copy } from "../src/copy";
import {
  createList,
  dialog,
  openList,
  outboxCount,
  signIn,
  synced,
  userMenu,
} from "./helpers";

// The sync API: src/server/sync.test.ts. The routes need a session:
// e2e/auth.spec.ts. The first pull into IndexedDB: e2e/realtime.spec.ts.

test.describe("sign-out", () => {
  // page.route does not see the requests that go through a service worker.
  test.use({ serviceWorkers: "block" });

  test("sign-out with a change that did not sync asks first (#115)", async ({
    page,
  }) => {
    // A sign-out ends the session: sign in for this test only.
    await signIn(page);
    const name = `Sign-out ${randomUUID().slice(0, 8)}`;
    await createList(page, name);
    await openList(page, name);
    await synced(page);

    // The push fails, thus the new item stays in the outbox.
    await page.route("**/api/sync/push", (route) => route.abort());
    await page.getByLabel(copy.addBar.name).fill("Milk");
    await page
      .getByRole("button", { name: copy.addBar.add, exact: true })
      .click();
    await expect.poll(() => outboxCount(page)).toBe(1);
    await userMenu(page, copy.header.settings);
    await expect(
      page.getByRole("heading", { level: 1, name: copy.settings.title }),
    ).toBeVisible();

    // The last sync fails: the dialog asks, and Cancel keeps everything.
    // (Offline, sign-out shows a toast and asks nothing, #181: pwa.spec.ts.)
    await userMenu(page, copy.header.signOut);
    const confirm = dialog(page, copy.header.signOutPendingTitle);
    await expect(confirm).toContainText(copy.header.signOutPendingBody(1));
    await confirm.getByRole("button", { name: copy.common.cancel }).click();
    await expect(confirm).toBeHidden();
    // Wait for the end of the hide animation: an open during it does nothing.
    await expect(page.locator("wa-dialog[open]")).toHaveCount(0);
    await expect(page).toHaveURL("/settings");
    expect(await outboxCount(page)).toBe(1);

    // It asks again. Sign out deletes it.
    await userMenu(page, copy.header.signOut);
    await expect(confirm).toContainText(copy.header.signOutPendingBody(1));
    await confirm.getByRole("button", { name: copy.header.signOut }).click();
    // The sign-out waits as long as 5 s for the service worker.
    await expect(page).toHaveURL("/sign-in", { timeout: 15_000 });
    expect(await outboxCount(page)).toBe(0);
  });
});
