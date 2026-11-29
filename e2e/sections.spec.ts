// Store sections: the section select in the add bar and in the item sheet,
// "Group by section" on the list page, and the section editor. The sections
// are for all lists and all tests: a test that edits them uses its own
// sections, with unique labels. The e2e server has no
// ANTHROPIC_API_KEY, thus no classifier: an Auto item stays in "Other".
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  dialog,
  itemAction,
  openList,
  openNewList,
  pickOption,
  scanSchemes,
  switchControl,
  synced,
  gotoReady,
  settingsTab,
} from "./helpers";

/** The labels of the first sections (migration 0014). Tests do not edit them. */
const LABELS: Record<string, string> = {
  "dairy-eggs": "Dairy, Cheese & Eggs",
  produce: "Produce",
  household: "Household",
  snacks: "Snack Foods",
};
const label = (key: string) => LABELS[key];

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
  const field = bar.getByRole("combobox", { name: copy.addBar.name });
  // After the item sheet, the focus stays in the closed sheet, and a fill
  // with no click does not reach the field. A person taps it first.
  await field.click();
  await field.fill(name);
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
  // Unique names: the section of a name is for all lists, and the other
  // browser runs this test too.
  const id = randomUUID().slice(0, 8);
  const [nails, milk, apples] = ["Nails", "Milk", "Apples"].map(
    (n) => `${n} ${id}`,
  );
  const list = `Sections ${id}`;
  await openNewList(page, list);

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

test("shows Group by section only while the unchecked items make 2 groups or more", async ({
  page,
}) => {
  const id = randomUUID().slice(0, 8);
  const [hammer, nails, cookies] = ["Hammer", "Nails", "Cookies"].map(
    (n) => `${n} ${id}`,
  );
  const list = `Few sections ${id}`;
  await openNewList(page, list);
  const toggle = page.getByRole("switch", { name: copy.sections.group });

  // No classifier in the tests: an Auto item stays "Other". One group.
  await add(page, hammer);
  await synced(page);
  await expect(toggle).toHaveCount(0);
  // One section only: still one group.
  await itemAction(page, hammer, copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByRole("combobox", { name: copy.sections.label }).click();
  await pickOption(sheet, label("household"));
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await add(page, nails, label("household"));
  await synced(page);
  await expect(toggle).toHaveCount(0);

  // A second section: two groups.
  await add(page, cookies, label("snacks"));
  await expect(switchControl(page, copy.sections.group)).toBeVisible();
  await expect(toggle).toBeEnabled();

  // Group, then check off the only snack: the unchecked items are in one
  // section now. No switch and no groups; the setting stays.
  await switchControl(page, copy.sections.group).click();
  await expect.poll(() => headings(page)).toHaveLength(2);
  await item(page, cookies).click();
  await expect(item(page, cookies)).toHaveAttribute("aria-checked", "true");
  await expect(toggle).toHaveCount(0);
  await expect.poll(() => headings(page)).toEqual([]);
  // Uncheck it: two groups again, grouped as before.
  await item(page, cookies).click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => headings(page)).toHaveLength(2);
});

test("adds, renames, deletes, and restores a section in the editor", async ({
  page,
}) => {
  const id = randomUUID().slice(0, 8);
  const baby = `Baby ${id}`;
  const infant = `Infant ${id}`;
  const [diapers, nails] = ["Diapers", "Nails"].map((n) => `${n} ${id}`);

  await gotoReady(page, "/settings");
  await settingsTab(page, "admin");
  await page.getByRole("link", { name: copy.sections.manage }).click();
  await expect(
    page.getByRole("heading", { name: copy.sections.title, level: 1 }),
  ).toBeVisible();

  // Add a section with a hint.
  await page.getByRole("button", { name: copy.sections.add }).click();
  const sheet = dialog(page, copy.sections.addTitle);
  await sheet.getByRole("textbox", { name: copy.sections.name }).fill(baby);
  const hints = sheet.getByRole("textbox", { name: copy.sections.hints });
  await hints.fill("Diapers");
  await hints.press("Enter");
  // A comma adds a hint too.
  await hints.pressSequentially("Wipes,");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  const row = page.getByRole("button", { name: new RegExp(`^${baby}`) });
  await expect(row).toContainText("Diapers, Wipes");
  await synced(page);

  // Pick it in the add bar of a list, and see its group.
  const list = `Editor ${id}`;
  await openNewList(page, list);
  await add(page, diapers, baby);
  await add(page, nails);
  await synced(page);
  await switchControl(page, copy.sections.group).click();
  await expect
    .poll(() => headings(page))
    .toEqual([baby.toUpperCase(), copy.sections.other.toUpperCase()]);

  // "Edit sections…" in the select opens the editor. Rename the section.
  const bar = page.getByRole("form", { name: copy.addBar.label });
  await bar.getByRole("button", { name: copy.addBar.details }).click();
  await bar.getByRole("combobox", { name: copy.sections.label }).click();
  await pickOption(bar, copy.sections.edit, { check: false });
  await expect(page).toHaveURL(/\/settings\/sections$/);
  await row.click();
  const edit = dialog(page, copy.sections.editTitle(baby));
  await edit.getByRole("textbox", { name: copy.sections.name }).fill(infant);
  await edit.getByRole("button", { name: copy.common.save }).click();
  await expect(edit).toBeHidden();
  const renamed = page.getByRole("button", { name: new RegExp(`^${infant}`) });
  await expect(renamed).toBeVisible();
  await synced(page);

  await gotoReady(page, "/");
  await openList(page, list);
  await expect
    .poll(() => headings(page))
    .toEqual([infant.toUpperCase(), copy.sections.other.toUpperCase()]);

  // Delete it: its item goes to "Other". Undo brings the section back.
  await gotoReady(page, "/settings/sections");
  await renamed.click();
  const del = dialog(page, copy.sections.editTitle(infant));
  await del.getByRole("button", { name: copy.sections.delete }).click();
  await expect(renamed).toHaveCount(0);
  await page
    .getByRole("button", { name: copy.common.undo, exact: true })
    .click();
  await expect(renamed).toBeVisible();
  await synced(page);
});

test.describe("only an admin edits the sections (#201)", () => {
  /** Opens the Section select of the add bar. */
  async function openSelect(page: Page) {
    const bar = page.getByRole("form", { name: copy.addBar.label });
    await bar.getByRole("button", { name: copy.addBar.details }).click();
    await bar.getByRole("combobox", { name: copy.sections.label }).click();
    await expect(
      bar.getByRole("option", { name: copy.sections.auto, exact: true }),
    ).toBeVisible();
    return bar;
  }

  test("an admin sees the Settings part, the page, and Edit sections…", async ({
    page,
  }) => {
    await gotoReady(page, "/settings");
    await settingsTab(page, "admin");
    await expect(
      page.getByRole("heading", { name: copy.sections.title, level: 2 }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: copy.sections.manage }),
    ).toBeVisible();

    await gotoReady(page, "/settings/sections");
    await expect(
      page.getByRole("heading", { name: copy.sections.title, level: 1 }),
    ).toBeVisible();
    // Back to Settings opens the Admin tab (#210).
    await page.getByRole("link", { name: copy.sections.back }).click();
    await expect(page).toHaveURL(/\/settings#admin$/);
    await expect(
      page.getByRole("tab", { name: copy.settings.tabs.admin, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("link", { name: copy.sections.manage }),
    ).toBeVisible();

    await openNewList(page, `Admin ${randomUUID().slice(0, 8)}`);
    const bar = await openSelect(page);
    await expect(
      bar.getByRole("option", { name: copy.sections.edit, exact: true }),
    ).toBeVisible();
  });

  test("another user does not see the editor, and still selects a section", async ({
    signedInPage,
  }) => {
    const haley = await signedInPage("haley");
    await gotoReady(haley, "/settings");
    await expect(
      haley.getByRole("heading", { name: copy.settings.title, level: 1 }),
    ).toBeVisible();
    await expect(
      haley.getByRole("tab", { name: copy.settings.tabs.general, exact: true }),
    ).toBeVisible();
    await expect(
      haley.getByRole("tab", { name: copy.settings.tabs.admin, exact: true }),
    ).toHaveCount(0);
    // A hash of a tab that is not there opens General.
    await gotoReady(haley, "/settings#admin");
    await expect(
      haley.getByRole("tab", { name: copy.settings.tabs.general, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      haley.getByRole("heading", { name: copy.sections.title }),
    ).toHaveCount(0);
    await expect(
      haley.getByRole("link", { name: copy.sections.manage }),
    ).toHaveCount(0);
    await scanSchemes(haley, "settings, not an admin");

    // The not-found page. With Cache Components the shell streams first,
    // thus the status stays 200 (docs/PLAN.md, Store sections).
    await gotoReady(haley, "/settings/sections");
    await expect(haley.getByText(copy.notFound.message)).toBeVisible();
    await expect(
      haley.getByRole("heading", { name: copy.sections.title }),
    ).toHaveCount(0);
    await expect(
      haley.getByRole("button", { name: copy.sections.add }),
    ).toHaveCount(0);
    await scanSchemes(haley, "section editor, not an admin");

    // The select has no "Edit sections…", and a pick still works.
    const id = randomUUID().slice(0, 8);
    const name = `Shampoo ${id}`;
    await openNewList(haley, `Not admin ${id}`);
    const bar = await openSelect(haley);
    await expect(
      bar.getByRole("option", { name: copy.sections.edit, exact: true }),
    ).toHaveCount(0);
    await pickOption(bar, label("household"));
    const field = bar.getByRole("combobox", { name: copy.addBar.name });
    await field.click();
    await field.fill(name);
    await bar
      .getByRole("button", { name: copy.addBar.add, exact: true })
      .click();
    await expect(item(haley, name)).toBeVisible();
    await synced(haley);
    await itemAction(haley, name, copy.item.edit);
    const sheet = dialog(haley, copy.itemSheet.title);
    await expect(
      sheet.getByRole("combobox", { name: copy.sections.label }),
    ).toHaveValue(label("household"));
  });
});
