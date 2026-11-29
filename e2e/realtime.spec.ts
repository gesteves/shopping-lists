import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "./fixtures";
import { gotoReady, pushOps } from "./helpers";

/** The names of the lists in the local Dexie database of `page`. */
function localListNames(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open("shopping-lists");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("lists")) {
            db.close();
            return resolve([]);
          }
          const all = db.transaction("lists").objectStore("lists").getAll();
          all.onsuccess = () => {
            resolve(all.result.map((l: { name: string }) => l.name));
            db.close();
          };
        };
      }),
  );
}

test("a change from one person shows up for the other at once", async ({
  page,
  signedInPage,
}, testInfo) => {
  // Emily writes through the sync API only, as the app does: no page load.
  const b = await signedInPage("haley");
  const stream = b.waitForResponse((res) => res.url().includes("/api/events"));
  const firstPull = b.waitForResponse((res) =>
    res.url().includes("/api/sync/pull"),
  );
  await gotoReady(b, "/");
  const events = await stream;
  await firstPull;
  expect(events.status()).toBe(200);
  expect(events.headers()["content-type"]).toContain("text/event-stream");
  // Not gzip: compression can hold the events in a buffer.
  expect(events.headers()["content-encoding"]).toBeUndefined();

  async function createList() {
    const name = `Realtime ${testInfo.project.name} ${randomUUID().slice(0, 8)}`;
    await pushOps(page.request, [
      { type: "createList", args: { listId: randomUUID(), name } },
    ]);
    return name;
  }

  // First, B finishes its first sync: the pull puts the lists in
  // IndexedDB. On a slow CI machine the first sync can take more than the
  // time of the check below.
  const first = await createList();
  await expect
    .poll(() => localListNames(b), { timeout: 15_000 })
    .toContain(first);

  // B gets a poke, syncs, and has the list. No reload.
  const name = await createList();
  await expect
    .poll(() => localListNames(b), { timeout: 5_000, intervals: [100] })
    .toContain(name);
});
