import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  dialog,
  gotoReady,
  listAction,
  openList,
  openNewList,
  synced,
  userMenuButton,
  reloadReady,
} from "./helpers";

/** The visible list index: the page on a phone, the sidebar on a desktop. */
function lists(page: Page) {
  return page
    .getByRole("region", { name: copy.lists.heading })
    .filter({ visible: true });
}

test("create, rename, delete, and undo a list, and keep them after a reload", async ({
  page,
}) => {
  await gotoReady(page, "/");
  const name = `Store ${randomUUID().slice(0, 8)}`;
  const renamed = `${name} renamed`;
  const header = `${name} header`;

  // Create. The one test that clicks the button: the other tests use
  // createList(), which presses Enter.
  await lists(page).getByLabel(copy.lists.newName).fill(name);
  await lists(page).getByRole("button", { name: copy.lists.create }).click();
  const row = lists(page).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText(copy.lists.nothingToGet);
  await synced(page);
  await reloadReady(page);
  await expect(lists(page).getByRole("link", { name })).toBeVisible();

  // Rename.
  await listAction(page, name, copy.common.rename);
  const input = lists(page).getByLabel(copy.lists.renameLabel(name));
  await input.fill(renamed);
  await input.press("Enter");
  await expect(lists(page).getByRole("link", { name: renamed })).toBeVisible();
  await synced(page);
  await reloadReady(page);
  await expect(lists(page).getByRole("link", { name: renamed })).toBeVisible();

  // Rename from the header of the list page.
  await openList(page, renamed);
  await page.getByRole("button", { name: copy.list.actions }).click();
  await page.getByRole("menuitem", { name: copy.common.rename }).click();
  const title = page.getByLabel(copy.lists.renameLabel(renamed));
  await title.fill(header);
  await title.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: header }),
  ).toBeVisible();
  await synced(page);
  await gotoReady(page, "/");
  await expect(lists(page).getByRole("link", { name: header })).toBeVisible();

  // Delete, after a confirmation.
  await listAction(page, header, copy.common.delete);
  const confirm = dialog(page, copy.lists.deleteTitle(header));
  await confirm.getByRole("button", { name: copy.common.cancel }).click();
  await expect(confirm).toBeHidden();
  // Wait for the end of the hide animation: an open during it does nothing.
  await expect(page.locator("wa-dialog[open]")).toHaveCount(0);
  await expect(lists(page).getByRole("link", { name: header })).toBeVisible();
  const remove = async () => {
    await listAction(page, header, copy.common.delete);
    await confirm
      .getByRole("button", { name: copy.lists.deleteConfirm })
      .click();
    await expect(lists(page).getByRole("link", { name: header })).toHaveCount(
      0,
    );
  };
  await remove();

  // Undo brings it back.
  await page
    .locator("wa-toast-item")
    .filter({ hasText: copy.lists.deleted(header) })
    .first()
    .getByRole("button", { name: copy.common.undo })
    .click();
  await expect(lists(page).getByRole("link", { name: header })).toBeVisible();
  // Wait for the end of the hide animation of the dialog.
  await expect(page.locator("wa-dialog[open]")).toHaveCount(0);

  // Delete it again, and it syncs.
  await remove();
  await synced(page);
  await page.reload();
  await expect(
    lists(page).getByRole("heading", { name: copy.lists.heading }),
  ).toBeVisible();
  await expect(lists(page).getByRole("link", { name: header })).toHaveCount(0);
});

test("the layout works at 375px and at 1280px", async ({ page }, testInfo) => {
  const name = `Layout ${randomUUID().slice(0, 8)}`;
  const id = await openNewList(page, name);
  for (const { width, height, sidebar } of [
    { width: 375, height: 740, sidebar: false },
    { width: 1280, height: 800, sidebar: true },
  ]) {
    await page.setViewportSize({ width, height });
    await gotoReady(page, `/lists/${id}`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    // The header is there on the list page too.
    await expect(userMenuButton(page)).toBeVisible();
    const aside = page.getByRole("complementary", { name: copy.lists.sidebar });
    if (sidebar) await expect(aside).toBeVisible();
    else {
      await expect(aside).toBeHidden();
      await expect(
        page.getByRole("link", { name: copy.list.back, exact: true }),
      ).toBeVisible();
    }
    // Nothing is wider than the screen.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `${width}px`).toBeLessThanOrEqual(0);

    const shot = testInfo.outputPath(`list-${width}.png`);
    await page.screenshot({ path: shot });
    await testInfo.attach(`list-${width}`, {
      path: shot,
      contentType: "image/png",
    });

    await page.goto("/");
    await expect(lists(page).getByRole("link", { name })).toBeVisible();
    const home = testInfo.outputPath(`home-${width}.png`);
    await page.screenshot({ path: home });
    await testInfo.attach(`home-${width}`, {
      path: home,
      contentType: "image/png",
    });
  }
});
