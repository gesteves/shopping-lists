// Store sections: the section select in the add bar and in the item sheet,
// and "Group by section" on the list page. The e2e server has no
// ANTHROPIC_API_KEY, thus no classifier: an Auto item stays in "Other".
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { copy } from "../src/copy";
import {
  createList,
  dialog,
  itemAction,
  openList,
  pickOption,
  signIn,
  switchControl,
  synced,
} from "./helpers";

const label = (key: string) =>
  copy.sections.all.find((s) => s.key === key)!.label;

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

/** The headings of the grouped view, in order. */
function headings(page: Page) {
  return page
    .locator("main section > h2")
    .filter({ visible: true })
    .allInnerTexts();
}

async function add(page: Page, name: string, section?: string) {
  const bar = page.getByRole("form", { name: copy.addBar.label });
  await bar.getByRole("combobox", { name: copy.addBar.name }).fill(name);
  if (section) {
    await bar.getByRole("button", { name: copy.addBar.details }).click();
    const select = bar.getByRole("combobox", { name: copy.sections.label });
    await select.click();
    await pickOption(bar, section);
  }
  await bar.getByRole("button", { name: copy.addBar.add, exact: true }).click();
  await expect(item(page, name)).toBeVisible();
}

test("groups the items by the selected section, by label", async ({ page }) => {
  await signIn(page);
  // Unique names: the section of a name is for all lists, and the other
  // browser runs this test too.
  const id = randomUUID().slice(0, 8);
  const [nails, milk, apples] = ["Nails", "Milk", "Apples"].map(
    (n) => `${n} ${id}`,
  );
  const list = `Sections ${id}`;
  await createList(page, list);
  await openList(page, list);

  await add(page, nails);
  await add(page, milk, label("dairy-eggs"));
  await add(page, apples, label("produce"));
  await synced(page);

  await switchControl(page, copy.sections.group).click();
  await expect
    .poll(() => headings(page))
    .toEqual([
      label("dairy-eggs").toUpperCase(),
      label("produce").toUpperCase(),
      copy.sections.other.toUpperCase(),
    ]);
  const other = page.getByRole("region", { name: copy.sections.other });
  await expect(other.getByRole("checkbox")).toHaveCount(1);
  await expect(item(page, nails)).toBeVisible();

  // The item sheet: Nails goes to Household, and "Other" is gone.
  await itemAction(page, nails, copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByRole("combobox", { name: copy.sections.label }).click();
  await pickOption(sheet, label("household"));
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect
    .poll(() => headings(page))
    .toEqual([
      label("dairy-eggs").toUpperCase(),
      label("household").toUpperCase(),
      label("produce").toUpperCase(),
    ]);
  await synced(page);

  // The switch stays on after a reload, on this device.
  await page.reload();
  await expect(
    page.getByRole("switch", { name: copy.sections.group }),
  ).toBeChecked();
  await expect.poll(() => headings(page)).toHaveLength(3);
});

test("hides Group by section until an item has a section, and disables it when all are checked", async ({
  page,
}) => {
  await signIn(page);
  const id = randomUUID().slice(0, 8);
  const hammer = `Hammer ${id}`;
  const list = `No sections ${id}`;
  await createList(page, list);
  await openList(page, list);

  // No classifier in the tests: an Auto item stays "Other".
  await add(page, hammer);
  await synced(page);
  await expect(
    page.getByRole("switch", { name: copy.sections.group }),
  ).toHaveCount(0);

  await itemAction(page, hammer, copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByRole("combobox", { name: copy.sections.label }).click();
  await pickOption(sheet, label("household"));
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(switchControl(page, copy.sections.group)).toBeVisible();
  const toggle = page.getByRole("switch", { name: copy.sections.group });
  await expect(toggle).toBeEnabled();

  // All checked: nothing to group, thus the switch is disabled.
  await item(page, hammer).click();
  await expect(item(page, hammer)).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toBeDisabled();
  await item(page, hammer).click();
  await expect(toggle).toBeEnabled();
});
