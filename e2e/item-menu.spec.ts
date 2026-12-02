// The "…" menu of an item row (#131): Edit, Move, Copy, Out of stock or In
// stock, and Delete. See "UI" in docs/PLAN.md.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  dialog,
  itemAction,
  openList,
  pickList,
  pickOption,
  pushLists,
  synced,
  gotoReady,
  reloadReady,
} from "./helpers";

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

function toast(page: Page, text: string) {
  return page.locator("wa-toast-item").filter({ hasText: text }).first();
}

/** The badge of an out-of-stock item. */
function badge(page: Page, name: string) {
  return item(page, name)
    .locator("wa-badge")
    .filter({ hasText: copy.item.outOfStock });
}

/**
 * Two new lists, through the sync API. The first one has the items. The
 * page shows the first one.
 */
async function twoLists(page: Page, items: string[]) {
  const id = randomUUID().slice(0, 8);
  const from = `Store A ${id}`;
  const to = `Store B ${id}`;
  const [fromId, toId] = await pushLists(page.request, [
    { name: from, items },
    { name: to },
  ]);
  await gotoReady(page, `/lists/${fromId}`);
  await expect(
    page.getByRole("heading", { level: 1, name: from }),
  ).toBeVisible();
  for (const name of items) await expect(item(page, name)).toBeVisible();
  return { from, to, fromId, toId };
}

/** The menu items of an item, by name. Opens the menu, then closes it. */
async function menuItems(page: Page, name: string) {
  await page
    .getByRole("button", { name: copy.item.more(name), exact: true })
    .filter({ visible: true })
    .click();
  const items = page.getByRole("menuitem").filter({ visible: true });
  await expect(items.first()).toBeVisible();
  const names = await items.allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  return names.map((n) => n.trim());
}

test("the menu edits an item; out of stock, delete, and undo show for both people", async ({
  page,
  signedInPage,
}) => {
  const { fromId } = await twoLists(page, ["Milk"]);
  const haley = await signedInPage("haley");
  await gotoReady(haley, `/lists/${fromId}`);
  await expect(item(haley, "Milk")).toBeVisible();

  expect(await menuItems(page, "Milk")).toEqual([
    copy.item.edit,
    copy.item.move,
    copy.item.copy,
    copy.item.markOutOfStock,
    copy.common.delete,
  ]);

  await itemAction(page, "Milk", copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await expect(sheet.getByLabel(copy.itemSheet.name)).toBeVisible();
  // No list picker: Move is in the menu. The section select is there.
  await expect(
    sheet.getByRole("combobox", { name: copy.item.targets }),
  ).toHaveCount(0);
  await expect(
    sheet.getByRole("button", { name: copy.common.delete }),
  ).toHaveCount(0);
  await sheet.getByLabel(copy.itemSheet.notes).fill("2%");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await expect(item(page, "Milk")).toContainText("2%");

  // The other person sees the badge.
  await itemAction(page, "Milk", copy.item.markOutOfStock);
  await expect(badge(page, "Milk")).toBeVisible();
  await expect(badge(haley, "Milk")).toBeVisible();

  // Delete, then undo: the item comes back for both people.
  await itemAction(page, "Milk", copy.common.delete);
  await expect(item(page, "Milk")).toHaveCount(0);
  // Undo first: the toast closes after 5 s, and a wait for the other
  // person can take that long (#176).
  await toast(page, copy.item.deleted("Milk"))
    .getByRole("button", { name: copy.common.undo })
    .click();
  await expect(item(page, "Milk")).toBeVisible();
  await expect(item(haley, "Milk")).toBeVisible();
});

test("move and copy an item to another list", async ({ page }) => {
  const { to } = await twoLists(page, ["Eggs", "Bread"]);

  // Move: the item goes to the other list.
  await itemAction(page, "Eggs", copy.item.move);
  await pickList(page, "move", "Eggs", to);
  await expect(item(page, "Eggs")).toHaveCount(0);
  await expect(toast(page, copy.item.moved("Eggs", to))).toBeVisible();

  // Copy: the item stays, and the other list gets one with the same fields.
  await itemAction(page, "Bread", copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByLabel(copy.itemSheet.notes).fill("Sourdough");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await itemAction(page, "Bread", copy.item.copy);
  await pickList(page, "copy", "Bread", to);
  await expect(toast(page, copy.item.copied("Bread", to))).toBeVisible();
  await expect(item(page, "Bread")).toBeVisible();

  // A second copy finds the name on the list: no second item.
  await itemAction(page, "Bread", copy.item.copy);
  await pickList(page, "copy", "Bread", to);
  await expect(toast(page, copy.item.copyOnList("Bread", to))).toBeVisible();
  await synced(page);

  await gotoReady(page, "/");
  await openList(page, to);
  await expect(item(page, "Eggs")).toBeVisible();
  await expect(item(page, "Bread")).toHaveCount(1);
  await expect(item(page, "Bread")).toContainText("Sourdough");
});

test("the Move dialog: a select, then Move; Cancel changes nothing", async ({
  page,
}) => {
  const { to } = await twoLists(page, ["Rice"]);

  // The select has the focus, and Move is disabled until a list is
  // selected.
  await itemAction(page, "Rice", copy.item.move);
  const picker = dialog(page, copy.item.moveTitle("Rice"));
  const select = picker.getByRole("combobox", { name: copy.item.targets });
  const confirm = picker.getByRole("button", {
    name: copy.item.move,
    exact: true,
  });
  await expect(select).toBeFocused();
  await expect(confirm).toBeDisabled();
  await select.click();
  await pickOption(picker, to);
  await expect(select).toHaveValue(to);
  await expect(confirm).toBeEnabled();

  // Cancel: no change.
  await picker.getByRole("button", { name: copy.common.cancel }).click();
  await expect(picker).toBeHidden();
  await expect(item(page, "Rice")).toBeVisible();

  // The dialog opens again with no list selected.
  await itemAction(page, "Rice", copy.item.move);
  await expect(select).toHaveValue("");
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await expect(item(page, "Rice")).toBeVisible();
});

test("out of stock: the badge, the offer, in stock, and a check", async ({
  page,
}) => {
  await twoLists(page, ["Milk"]);

  // Mark it: a badge, and a toast that offers Move and Copy.
  await itemAction(page, "Milk", copy.item.markOutOfStock);
  await expect(badge(page, "Milk")).toBeVisible();
  const offer = toast(page, copy.item.markedOutOfStock("Milk"));
  await expect(
    offer.getByRole("button", { name: copy.item.move }),
  ).toBeVisible();
  await expect(
    offer.getByRole("button", { name: copy.item.copy }),
  ).toBeVisible();
  // To decline, do nothing: the item stays on this list, out of stock.
  await synced(page);
  await reloadReady(page);
  await expect(badge(page, "Milk")).toBeVisible();

  // The menu now has Mark in stock.
  expect(await menuItems(page, "Milk")).toContain(copy.item.markInStock);
  await itemAction(page, "Milk", copy.item.markInStock);
  await expect(badge(page, "Milk")).toHaveCount(0);

  // A check marks it in stock, and a checked item has no stock item.
  await itemAction(page, "Milk", copy.item.markOutOfStock);
  await expect(badge(page, "Milk")).toBeVisible();
  await item(page, "Milk").click();
  await expect(item(page, "Milk")).toHaveAttribute("aria-checked", "true");
  await expect(badge(page, "Milk")).toHaveCount(0);
  const checkedMenu = await menuItems(page, "Milk");
  expect(checkedMenu).not.toContain(copy.item.markOutOfStock);
  expect(checkedMenu).not.toContain(copy.item.markInStock);
  expect(checkedMenu).toContain(copy.item.move);

  // The server has the same state.
  await synced(page);
  await page.reload();
  await expect(item(page, "Milk")).toHaveAttribute("aria-checked", "true");
  await expect(badge(page, "Milk")).toHaveCount(0);
});

test("out of stock, then Move or Copy from the offer: the other list has no badge", async ({
  page,
}) => {
  const { to, fromId, toId } = await twoLists(page, ["Basil", "Limes"]);

  // Move from the offer.
  await itemAction(page, "Basil", copy.item.markOutOfStock);
  await expect(badge(page, "Basil")).toBeVisible();
  await toast(page, copy.item.markedOutOfStock("Basil"))
    .getByRole("button", { name: copy.item.move })
    .click();
  await pickList(page, "move", "Basil", to);
  await expect(item(page, "Basil")).toHaveCount(0);

  // Copy from the offer: the item stays out of stock on this list.
  await itemAction(page, "Limes", copy.item.markOutOfStock);
  await toast(page, copy.item.markedOutOfStock("Limes"))
    .getByRole("button", { name: copy.item.copy })
    .click();
  await pickList(page, "copy", "Limes", to);
  await expect(toast(page, copy.item.copied("Limes", to))).toBeVisible();
  await expect(badge(page, "Limes")).toBeVisible();
  await synced(page);

  // The moved item and the copy are in stock on the other list.
  await gotoReady(page, `/lists/${toId}`);
  for (const name of ["Basil", "Limes"]) {
    await expect(item(page, name)).toBeVisible();
    await expect(badge(page, name)).toHaveCount(0);
  }
  await gotoReady(page, `/lists/${fromId}`);
  await expect(badge(page, "Limes")).toBeVisible();
});
