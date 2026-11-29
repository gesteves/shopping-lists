import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { DAY_MS, expiresAt, expiryVariant } from "../src/shared/expiry";
import {
  dialog,
  gotoReady,
  itemAction,
  pickList,
  pushOps,
  scanSchemes,
  synced,
  type TestOp,
} from "./helpers";

// Days are local calendar days (#112). The browser has a fixed time zone,
// so that the badges are the same on each machine. The test counts the days
// in the browser too (#176): the zone of the test process does not change.
const ZONE = "America/Denver";
test.use({ timezoneId: ZONE });

/** daysLeft(), in the time zone of the browser. */
function browserDaysLeft(page: Page, at: number, now: number) {
  return page.evaluate(
    ([at, now]) => {
      const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);
      const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
      return Math.max(0, days);
    },
    [at, now],
  );
}

/** Days that are left for each item: brand, warning, danger (tomorrow and today). */
const ITEMS = [
  { name: "Batteries", left: 10 },
  { name: "Foil", left: 5 },
  { name: "Tape", left: 1.2 },
  { name: "Glue", left: 0.05 },
];

/** A list with items that were checked long ago, through the sync API. */
async function seed(page: Page) {
  const listId = randomUUID();
  const otherId = randomUUID();
  const name = `Expiry ${randomUUID().slice(0, 8)}`;
  const other = `Expiry move ${randomUUID().slice(0, 8)}`;
  const now = Date.now();
  const created = now - 40 * DAY_MS;
  const ops: TestOp[] = [
    { type: "createList", args: { listId, name }, wall: created },
    {
      type: "createList",
      args: { listId: otherId, name: other },
      wall: created,
    },
  ];
  const checks: Record<string, number> = {};
  for (const item of ITEMS) {
    const itemId = randomUUID();
    const checkedAt = now - (30 - item.left) * DAY_MS;
    checks[item.name] = Math.floor(checkedAt);
    ops.push({
      type: "addItem",
      args: { itemId, listId, name: item.name },
      wall: created,
    });
    ops.push({ type: "check", args: { itemId }, wall: checkedAt });
  }
  await pushOps(page.request, ops);
  return { listId, name, other, checks };
}

function older(page: Page) {
  return page.getByRole("region", { name: copy.list.olderItems });
}

function row(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

test("old checked items show in Older items with a badge, and leave it on a change", async ({
  page,
}) => {
  const { listId, name, other, checks } = await seed(page);
  await gotoReady(page, `/lists/${listId}`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

  // The delete that comes soonest is last.
  const section = older(page);
  await expect(
    section.getByRole("heading", { level: 2, name: copy.list.olderItems }),
  ).toBeVisible();
  await expect
    .poll(() =>
      section
        .getByRole("checkbox")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-name"))),
    )
    .toEqual(ITEMS.map((i) => i.name));

  for (const item of ITEMS) {
    const days = await browserDaysLeft(
      page,
      expiresAt(checks[item.name]),
      Date.now(),
    );
    const badge = section
      .getByRole("listitem")
      .filter({ has: row(page, item.name) })
      .locator("wa-badge");
    await expect(badge).toHaveText(copy.item.expiresIn(days));
    await expect(badge).toHaveAttribute("variant", expiryVariant(days));
  }
  // The checks are on the server, thus no change waits.
  await synced(page);
  // The badges pass axe, in light and dark.
  await scanSchemes(page, "older items");

  // Uncheck: back in the main list, with no badge.
  await row(page, "Batteries").click();
  await expect(
    section.getByRole("checkbox", { name: /^Batteries/ }),
  ).toHaveCount(0);
  await expect(row(page, "Batteries")).toHaveAttribute("aria-checked", "false");

  // Edit: it unchecks the item.
  await itemAction(page, "Foil", copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByLabel(copy.itemSheet.notes).fill("Heavy duty");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await expect(section.getByRole("checkbox", { name: /^Foil/ })).toHaveCount(0);
  await expect(row(page, "Foil")).toHaveAttribute("aria-checked", "false");

  // Move: it goes to the other list, unchecked.
  await itemAction(page, "Tape", copy.item.move);
  await pickList(page, "move", "Tape", other);
  await expect(row(page, "Tape")).toHaveCount(0);
  await expect(section.getByRole("checkbox")).toHaveCount(1);

  // The server has the same rules: after a sync and a reload, the same.
  await synced(page);
  await page.reload();
  await expect(older(page).getByRole("checkbox")).toHaveCount(1);
  await expect(row(page, "Foil")).toHaveAttribute("aria-checked", "false");
});
