import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { dialog, gotoReady, openNewList, pushLists, synced } from "./helpers";

// Two people who add the same name make one row: src/server/ops.test.ts
// ("dedupe on addItem").

const unique = (prefix: string) => `${prefix} ${randomUUID().slice(0, 8)}`;

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

async function add(page: Page, name: string) {
  await page.getByRole("combobox", { name: copy.addBar.name }).fill(name);
  await page.getByRole("combobox", { name: copy.addBar.name }).press("Enter");
}

test("typing suggests past items from every list", async ({ page }) => {
  // A rare name, so other tests do not change the order.
  const word = `Kohlrabi${randomUUID().slice(0, 4)}`;
  const [, second] = await pushLists(page.request, [
    { name: unique("Past"), items: [`${word} purple`] },
    { name: unique("Next") },
  ]);
  await gotoReady(page, `/lists/${second}`);
  const box = page.getByRole("combobox", { name: copy.addBar.name });
  await box.fill(word.toLowerCase());
  const options = page.getByRole("listbox", { name: copy.addBar.suggestions });
  await expect(
    options.getByRole("option", { name: `${word} purple` }),
  ).toBeVisible();

  // The keyboard picks a suggestion.
  await box.press("ArrowDown");
  await expect(
    options.getByRole("option", { name: `${word} purple` }),
  ).toHaveAttribute("aria-selected", "true");
  await box.press("Enter");
  await expect(item(page, `${word} purple`)).toBeVisible();
  await expect(box).toHaveValue("");
});

test("a name already on the list asks first; Cancel keeps the fields", async ({
  page,
}) => {
  await openNewList(page, unique("Dupes"), ["Butter"]);
  await expect(item(page, "Butter")).toBeVisible();

  // Unchecked: offer more. Cancel keeps the name, quantity, and notes.
  const bar = page.getByRole("form", { name: copy.addBar.label });
  const box = bar.getByRole("combobox", { name: copy.addBar.name });
  await box.fill("butter");
  await bar.getByRole("button", { name: copy.addBar.details }).click();
  await bar.getByRole("button", { name: copy.stepper.increment }).click();
  await bar.getByRole("textbox", { name: copy.addBar.notes }).fill("Salted");
  await bar.getByRole("button", { name: copy.addBar.add, exact: true }).click();
  const more = dialog(page, copy.addBar.duplicateTitle("Butter"));
  await expect(more.getByText(copy.addBar.duplicateBody(2, 3))).toBeVisible();
  await more.getByRole("button", { name: copy.common.cancel }).click();
  await expect(more).toBeHidden();
  await expect(box).toHaveValue("butter");
  await expect(
    bar.getByRole("textbox", { name: copy.addBar.notes }),
  ).toHaveValue("Salted");
  await expect(
    bar.getByRole("spinbutton", { name: copy.addBar.quantity }),
  ).toHaveValue("2");

  // Add again, and confirm: one row with the sum.
  await bar.getByRole("button", { name: copy.addBar.add, exact: true }).click();
  await more
    .getByRole("button", { name: copy.addBar.duplicateConfirm })
    .click();
  await expect(item(page, "Butter")).toContainText(copy.item.quantity(3));

  // Checked: offer to uncheck it.
  await item(page, "Butter").click();
  await expect(item(page, "Butter")).toHaveAttribute("aria-checked", "true");
  await add(page, "Butter");
  await dialog(page, copy.addBar.checkedTitle("Butter"))
    .getByRole("button", { name: copy.addBar.checkedConfirm })
    .click();
  await expect(item(page, "Butter")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("checkbox", { name: /^Butter/ })).toHaveCount(1);
});

test("a checked duplicate keeps the quantity and the notes that the user typed", async ({
  page,
}) => {
  await openNewList(page, unique("Dupes"), ["Flour"]);
  await item(page, "Flour").click();
  await expect(item(page, "Flour")).toHaveAttribute("aria-checked", "true");

  const bar = page.getByRole("form", { name: copy.addBar.label });
  await bar.getByRole("combobox", { name: copy.addBar.name }).fill("flour");
  await bar.getByRole("button", { name: copy.addBar.details }).click();
  await bar.getByRole("button", { name: copy.stepper.increment }).click();
  await bar.getByRole("button", { name: copy.stepper.increment }).click();
  await bar.getByRole("textbox", { name: copy.addBar.notes }).fill("Rye");
  await bar.getByRole("button", { name: copy.addBar.add, exact: true }).click();
  const prompt = dialog(page, copy.addBar.checkedTitle("Flour"));
  await expect(
    prompt.getByText(
      copy.addBar.checkedBodyChanges(3, { notes: true, url: false }),
    ),
  ).toBeVisible();
  const saved = page.waitForResponse("**/api/sync/push");
  await prompt
    .getByRole("button", { name: copy.addBar.checkedConfirm })
    .click();
  await expect(item(page, "Flour")).toHaveAttribute("aria-checked", "false");
  await expect(item(page, "Flour")).toContainText(copy.item.quantity(3));
  await expect(item(page, "Flour")).toContainText("Rye");

  // The server has it too.
  await saved;
  await synced(page);
  await page.reload();
  await expect(item(page, "Flour")).toHaveAttribute("aria-checked", "false");
  await expect(item(page, "Flour")).toContainText(copy.item.quantity(3));
  await expect(item(page, "Flour")).toContainText("Rye");
});
