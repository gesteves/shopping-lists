import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import {
  anyCount,
  dialog,
  escapeRegExp,
  listIndex,
  openNewList,
  pushOps,
  synced,
  itemAction,
  gotoReady,
} from "./helpers";

/** Make a list with these items through the sync API, and open it. */
async function newList(page: Page, items: string[] = []) {
  const name = `Items ${randomUUID().slice(0, 8)}`;
  const id = await openNewList(page, name, items);
  return { name, id };
}

async function add(page: Page, name: string) {
  await page.getByLabel(copy.addBar.name).fill(name);
  await page
    .getByRole("button", { name: copy.addBar.add, exact: true })
    .click();
  await expect(item(page, name)).toBeVisible();
}

function item(page: Page, name: string) {
  return page.getByRole("checkbox", { name: new RegExp(`^${name}\\b`) });
}

/**
 * The item names, in the order on the screen: the unchecked items, then the
 * checked items (a list of their own, below a divider).
 */
async function order(page: Page) {
  return page
    .getByRole("list", { name: copy.list.items, exact: true })
    .or(page.getByRole("list", { name: copy.list.checkedItems }))
    .getByRole("checkbox")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-name")));
}

test("add, check, uncheck, edit, and delete items, in order", async ({
  page,
}) => {
  await newList(page);

  await add(page, "Milk");
  await add(page, "Eggs");
  await add(page, "Bread");
  // By name, not by the last update (#226).
  await expect.poll(() => order(page)).toEqual(["Bread", "Eggs", "Milk"]);

  // Check: the item goes below the unchecked items.
  await item(page, "Bread").click();
  await expect(item(page, "Bread")).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => order(page)).toEqual(["Eggs", "Milk", "Bread"]);

  // Uncheck: it goes back to its place by name.
  await item(page, "Bread").click();
  await expect(item(page, "Bread")).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => order(page)).toEqual(["Bread", "Eggs", "Milk"]);

  // Edit the name, the quantity, and the notes.
  await itemAction(page, "Milk", copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await expect(
    sheet.getByText(copy.item.added("Emily", copy.time.justNow), {
      exact: true,
    }),
  ).toBeVisible();
  await sheet.getByLabel(copy.itemSheet.name).fill("Oat milk");
  await sheet.getByRole("button", { name: copy.stepper.increment }).click();
  await sheet.getByRole("button", { name: copy.stepper.increment }).click();
  await sheet.getByLabel(copy.itemSheet.notes).fill("Barista edition");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await expect(item(page, "Oat milk")).toContainText(copy.item.quantity(3));
  await expect(item(page, "Oat milk")).toContainText("Barista edition");
  await expect.poll(() => order(page)).toEqual(["Bread", "Eggs", "Oat milk"]);

  // Delete from the menu.
  await itemAction(page, "Eggs", copy.common.delete);
  await expect(item(page, "Eggs")).toHaveCount(0);

  // The server has it all: a reload shows the same list.
  await synced(page);
  await page.reload();
  await expect(item(page, "Oat milk")).toBeVisible();
  await expect.poll(() => order(page)).toEqual(["Bread", "Oat milk"]);
});

test("every item action works offline and syncs when online", async ({
  page,
  context,
}) => {
  await newList(page, ["Apples", "Pears"]);

  await context.setOffline(true);
  await add(page, "Plums");
  await item(page, "Apples").click();
  await itemAction(page, "Pears", copy.item.edit);
  const sheet = dialog(page, copy.itemSheet.title);
  await sheet.getByLabel(copy.itemSheet.notes).fill("Ripe");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await itemAction(page, "Plums", copy.common.delete);
  await expect(
    page.getByText(anyCount(copy.sync.offlineWithChanges)),
  ).toBeVisible();
  await expect.poll(() => order(page)).toEqual(["Pears", "Apples"]);

  await context.setOffline(false);
  await synced(page);
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Pears", "Apples"]);
  await expect(item(page, "Apples")).toHaveAttribute("aria-checked", "true");
  await expect(item(page, "Pears")).toContainText("Ripe");
});

test("the lists page shows the name of one item", async ({ page }) => {
  const { name } = await newList(page);
  await add(page, "Milk");
  await page.goto("/");
  const row = page
    .getByRole("region", { name: copy.lists.heading })
    .filter({ visible: true })
    .getByRole("listitem")
    .filter({ hasText: name });
  await expect(row).toContainText(copy.lists.names(["Milk"]));
});

test("fast entry keeps every item", async ({ page }) => {
  await newList(page);
  const names = ["Bananas", "Greek yogurt", "Sourdough", "Coffee beans"];
  for (const name of names) {
    await page.getByLabel(copy.addBar.name).fill(name);
    await page.getByLabel(copy.addBar.name).press("Enter");
  }
  await expect
    .poll(async () => (await order(page)).sort())
    .toEqual([...names].sort());
});

test("a paste of many lines adds one item for each line (#184)", async ({
  page,
}) => {
  await newList(page);
  await add(page, "Eggs");
  const field = page.getByLabel(copy.addBar.name);
  // A paste event with the text of the clipboard. WebKit gives no
  // clipboard access to the test, thus the event carries the data.
  await field.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: data });
    el.dispatchEvent(event);
  }, "Milk\n\nbutter\r\neggs\nMilk\n");
  await expect
    .poll(async () => (await order(page)).sort())
    .toEqual(["Eggs", "Milk", "butter"].sort());
  await expect(
    page.locator("wa-toast-item", { hasText: copy.addBar.pasted(2, 0, 1) }),
  ).toBeVisible();
  // The lines are not joined in the field.
  await expect(field).toHaveValue("");
});

test("the quantity badge is centered on the last line of the name", async ({
  page,
}) => {
  await newList(page);
  const short = "Coffee";
  const long =
    "Extra large family size box of whole grain breakfast cereal with dried strawberries, almonds, and honey clusters";
  await add(page, short);
  await add(page, long);
  for (const name of [short, long]) {
    await itemAction(page, name, copy.item.edit);
    const sheet = dialog(page, copy.itemSheet.title);
    await sheet.getByRole("button", { name: copy.stepper.increment }).click();
    await sheet.getByRole("button", { name: copy.common.save }).click();
    await expect(sheet).toBeHidden();
    await expect(item(page, name)).toContainText(copy.item.quantity(2));
  }

  for (const name of [short, long]) {
    const { lines, offset } = await item(page, name)
      .locator("wa-badge")
      .evaluate((badge) => {
        const rects =
          badge.parentElement!.previousElementSibling!.getClientRects();
        const line = rects[rects.length - 1];
        const box = badge.getBoundingClientRect();
        return {
          lines: rects.length,
          offset: box.top + box.height / 2 - (line.top + line.height / 2),
        };
      });
    if (name === long) expect(lines).toBeGreaterThan(1);
    expect(Math.abs(offset), name).toBeLessThanOrEqual(2);
  }
});

/** The item names in the local Dexie database of `page`. */
function localItemNames(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("shopping-lists");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction("items").objectStore("items").getAll();
          all.onsuccess = () => {
            resolve(all.result.map((i: { name: string }) => i.name));
            db.close();
          };
        };
      }),
  );
}

test("the sheet keeps the edits of the other person", async ({
  page,
  signedInPage,
}) => {
  await newList(page, ["Milk", "Eggs"]);
  const sheet = dialog(page, copy.itemSheet.title);

  const haley = await signedInPage("haley");
  await gotoReady(haley, page.url());
  const haleySheet = dialog(haley, copy.itemSheet.title);
  await itemAction(haley, "Milk", copy.item.edit);
  await expect(haleySheet.getByLabel(copy.itemSheet.name)).toBeVisible();

  // Emily renames the item while the sheet of Haley is open.
  await itemAction(page, "Milk", copy.item.edit);
  await sheet.getByLabel(copy.itemSheet.name).fill("Oat milk");
  await sheet.getByRole("button", { name: copy.common.save }).click();
  await expect(sheet).toBeHidden();
  await synced(page);
  await expect.poll(() => localItemNames(haley)).toContain("Oat milk");

  // Haley changes only the quantity. The rename stays.
  await haleySheet
    .getByRole("button", { name: copy.stepper.increment })
    .click();
  await haleySheet.getByRole("button", { name: copy.common.save }).click();
  await expect(haleySheet).toBeHidden();
  await expect(item(haley, "Oat milk")).toContainText(copy.item.quantity(2));
  await expect(item(page, "Oat milk")).toContainText(copy.item.quantity(2));

  // Emily deletes an item while the sheet of Haley is open: it closes.
  await itemAction(haley, "Eggs", copy.item.edit);
  await expect(haleySheet.getByLabel(copy.itemSheet.name)).toBeVisible();
  await itemAction(page, "Eggs", copy.common.delete);
  await expect(haleySheet).toBeHidden();
  await expect(
    haley.locator("wa-toast-item", { hasText: copy.itemSheet.gone("Eggs") }),
  ).toBeVisible();
  await expect(item(haley, "Eggs")).toHaveCount(0);
});

test("the sync status does not make the header wrap", async ({
  page,
  context,
}) => {
  await newList(page, ["Apples"]);
  const title = page.getByRole("banner").getByRole("link", {
    name: copy.app.name,
  });
  const before = (await title.boundingBox())?.height;

  await context.setOffline(true);
  await add(page, "Plums");
  const status = page.getByRole("status").filter({
    hasText: copy.sync.offlineWithChanges(1),
  });
  await expect(status).toBeVisible();
  // The app name and the status each stay on one line.
  expect((await title.boundingBox())?.height).toBe(before);
  expect((await status.boundingBox())?.height).toBeLessThanOrEqual(before!);
  await context.setOffline(false);
  await synced(page);
});

test.describe("sync errors", () => {
  // page.route does not see the requests that go through a service worker.
  test.use({ serviceWorkers: "block" });

  test("the header shows a sync error", async ({ page }) => {
    await gotoReady(page, "/");
    await page.route("**/api/sync/pull*", (route) =>
      route.fulfill({ status: 500 }),
    );
    await page.reload();
    await expect(
      page.getByRole("status").filter({ hasText: copy.sync.error }),
    ).toBeVisible();
  });
});

test("an add that fails on the device shows a toast", async ({ page }) => {
  await newList(page);
  await synced(page);
  // IndexedDB refuses each new row, as when the disk is full. The outbox
  // entry of a write is a new row.
  await page.evaluate(() => {
    IDBObjectStore.prototype.add = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
  });
  await page.getByLabel(copy.addBar.name).fill("Tent");
  await page.getByLabel(copy.addBar.name).press("Enter");
  await expect(
    page.locator("wa-toast-item", { hasText: copy.addBar.failed("Tent") }),
  ).toBeVisible();
  await expect(item(page, "Tent")).toHaveCount(0);
});

test("adds to a list deleted offline give one toast and one new list", async ({
  page,
  context,
  signedInPage,
}) => {
  const { name, id: listId } = await newList(page);

  // Offline, this device adds three items. Then Haley deletes the list.
  await context.setOffline(true);
  for (const thing of ["Tent", "Stove", "Lantern"]) {
    await page.getByLabel(copy.addBar.name).fill(thing);
    await page.getByLabel(copy.addBar.name).press("Enter");
    await expect(item(page, thing)).toBeVisible();
  }
  const haley = await signedInPage("haley");
  await pushOps(haley.request, [{ type: "deleteList", args: { listId } }]);

  // Online, the server refuses the three adds. One toast offers a new list.
  await context.setOffline(false);
  const toast = page.locator("wa-toast-item", {
    hasText: copy.toasts.listDeletedMany(name, 3, "add"),
  });
  await expect(toast).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("wa-toast-item", { hasText: name })).toHaveCount(1);
  await toast.getByRole("button", { name: copy.toasts.recreate }).click();
  await expect(page).not.toHaveURL(new RegExp(listId));
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  for (const thing of ["Tent", "Stove", "Lantern"]) {
    await expect(item(page, thing)).toBeVisible();
  }
  await synced(page);

  // One new list on the index.
  await page.goto("/");
  await expect(
    listIndex(page).getByRole("link", {
      name: new RegExp(`^${escapeRegExp(name)}\\b`),
    }),
  ).toHaveCount(1);
});

test("the add bar stays at the bottom of the screen on a long list", async ({
  page,
}) => {
  await newList(
    page,
    Array.from({ length: 30 }, (_, i) => `Long ${i}`),
  );
  const bar = page.getByRole("form", { name: copy.addBar.label });
  const height = await page.evaluate(() => innerHeight);
  const barBottom = async () => {
    const box = await bar.boundingBox();
    return box ? Math.round(box.y + box.height) : null;
  };
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(barBottom).toBe(height);

  // iOS 26 can keep the offset of the visual viewport after the keyboard
  // closes: the screen is then below the layout viewport. The bar follows
  // the screen, not the layout viewport.
  await page.evaluate(() => {
    const vv = window.visualViewport!;
    const state = window as unknown as { fakeTop: number };
    state.fakeTop = 200;
    Object.defineProperty(vv, "offsetTop", {
      configurable: true,
      get: () => state.fakeTop,
    });
    window.dispatchEvent(new Event("scroll"));
  });
  await expect.poll(barBottom).toBe(height + 200);

  await page.evaluate(() => {
    (window as unknown as { fakeTop: number }).fakeTop = 0;
    window.visualViewport!.dispatchEvent(new Event("resize"));
  });
  await expect.poll(barBottom).toBe(height);
});
