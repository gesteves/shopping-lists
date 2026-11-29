import { randomUUID } from "node:crypto";
import { expect, test } from "./fixtures";
import { copy } from "../src/copy";
import { gotoReady, itemAction, openList, openNewList } from "./helpers";

// The TTL of a page that closes with no message: src/server/presence.test.ts
// (a fake clock).

test("each person sees what the other has open and is editing", async ({
  page: a,
  signedInPage,
}) => {
  const b = await signedInPage("haley");
  await gotoReady(b, "/");

  // A list with one item. A opens it. B gets it through realtime.
  const name = `Presence ${randomUUID().slice(0, 8)}`;
  await openNewList(a, name, ["Milk"]);

  const indexB = b
    .getByRole("region", { name: copy.lists.heading })
    .filter({ visible: true });
  const rowB = indexB.getByRole("listitem").filter({ hasText: name });
  await expect(rowB).toBeVisible();

  // A has the list open: B sees a dot on the row.
  const dot = rowB.getByRole("img", { name: copy.presence.viewing("Emily") });
  await expect(dot).toBeVisible({ timeout: 5_000 });

  // A edits the item: B sees the badge in the list.
  await openList(b, name);
  await itemAction(a, "Milk", copy.item.edit);
  const badge = b
    .getByRole("checkbox", { name: /^Milk/ })
    .getByText(copy.item.editing(["Emily"]));
  await expect(badge).toBeVisible({ timeout: 5_000 });

  // A closes the sheet, then leaves the list.
  await a.keyboard.press("Escape");
  await expect(badge).toBeHidden({ timeout: 5_000 });
  // Leave in the app, as a person does.
  await a.getByRole("link", { name: copy.app.name }).click();
  await expect(a).toHaveURL("/");
  await b.getByRole("link", { name: copy.app.name }).click();
  // Only this row: other tests also sign in as Emily.
  const row = b
    .getByRole("region", { name: copy.lists.heading })
    .filter({ visible: true })
    .getByRole("listitem")
    .filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(
    row.getByRole("img", { name: copy.presence.viewing("Emily") }),
  ).toHaveCount(0, { timeout: 5_000 });
});
