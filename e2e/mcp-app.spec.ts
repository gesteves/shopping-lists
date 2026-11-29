// The list view in Claude (MCP Apps, #204). A small host (mcp-app-host.ts)
// shows the view in a sandboxed frame, and sends its tool calls to /mcp
// with a token, as Claude does. Each change must get to the server.
import { buildSync } from "esbuild";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { VIEW_HTML } from "../src/server/mcp/generated/view-html";
import {
  connectClient,
  mcpCall,
  pullAll,
  pushLists,
  scanSchemes,
} from "./helpers";

const t = copy.mcpApp;

// Nothing listens on this port: page.route answers for it.
const HOST = "http://127.0.0.1:59998";

const hostScript = buildSync({
  entryPoints: [join(__dirname, "mcp-app-host.ts")],
  bundle: true,
  format: "iife",
  write: false,
  logLevel: "error",
}).outputFiles[0].text;

/** Opens the host page, with tool calls to /mcp as the token owner. */
async function openHost(page: Page, token: string) {
  await page.exposeFunction(
    "hostCallTool",
    async (name: string, args: Record<string, unknown>) => {
      const res = await mcpCall(page.request, token, "tools/call", {
        name,
        arguments: args,
      });
      return ((await res.json()) as { result: unknown }).result;
    },
  );
  await page.route(`${HOST}/**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Host</title></head><body><main><script>${hostScript}</script></main></body></html>`,
    }),
  );
  await page.goto(`${HOST}/`);
}

/** Calls a tool as Claude does, and gives the view its result. */
async function showTool(
  page: Page,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await mcpCall(page.request, token, "tools/call", {
    name,
    arguments: args,
  });
  const { result } = (await res.json()) as { result: unknown };
  await page.evaluate(([html, r]) => window.startView(html, r as never), [
    VIEW_HTML,
    result,
  ] as const);
  return page.frameLocator("iframe");
}

test("check, change, and add items in the view", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `View ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [
    {
      name,
      items: [
        "Pears",
        { name: "Oat milk", notes: "Unsweetened" },
        { name: "Sourdough", url: "https://www.example.com/bread" },
      ],
    },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  const app = page.request;
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "get_list", { list: listId });

  await expect(view.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(view.getByText("Unsweetened")).toBeVisible();
  await scanSchemes(page, "MCP view");

  // The link of an item opens through the host.
  await view
    .getByRole("button", { name: `${t.linkFor("Sourdough")}example.com` })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.openedLinks))
    .toEqual(["https://www.example.com/bread"]);

  const items = async () =>
    (await pullAll(app)).items.filter((i) => i.listId === listId);

  // Check off an item.
  await view.getByRole("checkbox", { name: t.check("Pears") }).click();
  await expect
    .poll(async () => (await items()).find((i) => i.name === "Pears")?.checked)
    .toBe(true);
  await expect(view.getByRole("button", { name: t.checked(1) })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => window.modelContext))
    .toContain(t.context.checked("Pears", name));

  // Change the quantity: two taps make one save.
  const more = view.getByRole("button", { name: t.more("Oat milk") });
  await more.click();
  await more.click();
  await expect
    .poll(
      async () => (await items()).find((i) => i.name === "Oat milk")?.quantity,
    )
    .toBe(3);

  // Edit the notes, and mark it out of stock.
  await view.getByRole("button", { name: t.edit("Oat milk") }).click();
  await view.getByLabel(t.notes).fill("Barista");
  await view.getByLabel(t.outOfStock).check();
  await view.getByRole("button", { name: t.save }).click();
  await expect
    .poll(async () => {
      const oat = (await items()).find((i) => i.name === "Oat milk");
      return [oat?.notes, oat?.outOfStockAt !== null];
    })
    .toEqual(["Barista", true]);
  await expect(view.getByText(t.outOfStock)).toBeVisible();

  // Add an item.
  await view.getByLabel(t.addLabel).fill("Bread");
  await view.getByRole("button", { name: t.add, exact: true }).click();
  await expect(
    view.getByRole("checkbox", { name: t.check("Bread") }),
  ).toBeVisible();
  expect((await items()).map((i) => i.name).sort()).toEqual([
    "Bread",
    "Oat milk",
    "Pears",
    "Sourdough",
  ]);

  // Uncheck the first item again.
  await view.getByRole("button", { name: t.checked(1) }).click();
  await view.getByRole("checkbox", { name: t.uncheck("Pears") }).click();
  await expect
    .poll(async () => (await items()).find((i) => i.name === "Pears")?.checked)
    .toBe(false);
});

test("the list index opens a list", async ({ page, request, baseURL }) => {
  const name = `Index ${randomUUID().slice(0, 8)}`;
  await pushLists(page.request, [{ name, items: ["Apples"] }]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "list_lists", {});

  await expect(
    view.getByRole("heading", { level: 1, name: t.heading }),
  ).toBeVisible();
  await view.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(view.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    view.getByRole("checkbox", { name: t.check("Apples") }),
  ).toBeVisible();

  // Back to the index.
  await view.getByRole("button", { name: t.allLists }).click();
  await expect(
    view.getByRole("heading", { level: 1, name: t.heading }),
  ).toBeVisible();
});
