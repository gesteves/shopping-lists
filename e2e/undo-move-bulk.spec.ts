import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  dialog,
  gotoReady,
  itemAction,
  pickOption,
  pushLists,
  pushOps,
  reloadReady,
  synced,
} from "./helpers";

// Other checks of these screens (#177): delete and undo of an item, and the
// other person: e2e/item-menu.spec.ts. Move an item: e2e/item-menu.spec.ts.
// Delete and undo of a list, and rename from the header: e2e/lists.spec.ts.

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

function toast(page: Page, text: string | RegExp) {
  return page.locator("wa-toast-item").filter({ hasText: text }).first();
}

test("a sync while the Move dialog is open keeps the selected list", async ({
  page,
}) => {
  const from = `Keep from ${randomUUID().slice(0, 8)}`;
  const to = `Keep to ${randomUUID().slice(0, 8)}`;
  const itemId = randomUUID();
  const [fromId] = await pushLists(page.request, [
    { name: from },
    { name: to },
  ]);
  await pushOps(page.request, [
    { type: "addItem", args: { itemId, listId: fromId, name: "Salsa" } },
  ]);
  await gotoReady(page, `/lists/${fromId}`);
  await expect(item(page, "Salsa")).toBeVisible();

  await itemAction(page, "Salsa", copy.item.move);
  const picker = dialog(page, copy.item.moveTitle("Salsa"));
  const confirm = picker.getByRole("button", {
    name: copy.item.move,
    exact: true,
  });
  await picker.getByRole("combobox", { name: copy.item.targets }).click();
  await pickOption(picker, to);
  await expect(confirm).toBeEnabled();

  // Another device edits the item while the dialog is open. The page pulls
  // it, and the view gives a new row for the item. The selection stays.
  await pushOps(page.request, [
    { type: "updateItem", args: { itemId, fields: { notes: "Medium" } } },
  ]);
  await expect(item(page, "Salsa")).toContainText("Medium");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(picker).toBeHidden();
  await expect(toast(page, copy.item.moved("Salsa", to))).toBeVisible();
});

test("check all, uncheck all, and delete checked items, with undo", async ({
  page,
}) => {
  const name = `Bulk ${randomUUID().slice(0, 8)}`;
  const [id] = await pushLists(page.request, [
    { name, items: ["Rice", "Beans", "Salsa"] },
  ]);
  await gotoReady(page, `/lists/${id}`);
  for (const n of ["Rice", "Beans", "Salsa"]) {
    await expect(item(page, n)).toBeVisible();
  }
  await item(page, "Rice").click();
  await expect(item(page, "Rice")).toHaveAttribute("aria-checked", "true");
  const menu = (label: string) =>
    page
      .getByRole("button", { name: copy.list.actions })
      .click()
      .then(() =>
        page.getByRole("menuitem", { name: label, exact: true }).click(),
      );

  // Check all, then undo: only the items that it checked go back.
  await menu(copy.list.checkAll);
  for (const n of ["Rice", "Beans", "Salsa"]) {
    await expect(item(page, n)).toHaveAttribute("aria-checked", "true");
  }
  await toast(page, copy.list.checkedAll(2))
    .getByRole("button", { name: copy.common.undo })
    .click();
  await expect(item(page, "Beans")).toHaveAttribute("aria-checked", "false");
  await expect(item(page, "Salsa")).toHaveAttribute("aria-checked", "false");
  await expect(item(page, "Rice")).toHaveAttribute("aria-checked", "true");

  // Check all, and it syncs.
  await menu(copy.list.checkAll);
  await expect(item(page, "Salsa")).toHaveAttribute("aria-checked", "true");
  await synced(page);
  await page.reload();
  await expect(item(page, "Beans")).toHaveAttribute("aria-checked", "true");

  // Uncheck all, then undo.
  await menu(copy.list.uncheckAll);
  for (const n of ["Rice", "Beans", "Salsa"]) {
    await expect(item(page, n)).toHaveAttribute("aria-checked", "false");
  }
  await toast(page, copy.list.unchecked(3))
    .getByRole("button", { name: copy.common.undo })
    .click();
  await expect(item(page, "Rice")).toHaveAttribute("aria-checked", "true");

  // Uncheck all, and it syncs.
  await menu(copy.list.uncheckAll);
  await expect(item(page, "Rice")).toHaveAttribute("aria-checked", "false");
  await synced(page);
  await reloadReady(page);
  await expect(item(page, "Rice")).toHaveAttribute("aria-checked", "false");

  // Delete the checked items, after a confirmation, then undo.
  await item(page, "Salsa").click();
  await expect(item(page, "Salsa")).toHaveAttribute("aria-checked", "true");
  const deleteChecked = async () => {
    await menu(copy.list.deleteChecked);
    await dialog(page, copy.list.deleteCheckedTitle(1, name))
      .getByRole("button", { name: copy.list.deleteCheckedConfirm })
      .click();
    await expect(item(page, "Salsa")).toHaveCount(0);
    await expect(item(page, "Rice")).toBeVisible();
  };
  await deleteChecked();
  await toast(page, copy.list.deletedChecked(1))
    .getByRole("button", { name: copy.common.undo })
    .click();
  await expect(item(page, "Salsa")).toBeVisible();

  // Delete them again, and it syncs.
  await deleteChecked();
  await synced(page);
  await page.reload();
  await expect(item(page, "Salsa")).toHaveCount(0);
  await expect(item(page, "Beans")).toBeVisible();
});
