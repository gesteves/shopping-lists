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
  pushOps,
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

/**
 * Opens the host page, with tool calls to /mcp as the token owner. The page
 * paints the chat surface in light and dark, as Claude does: the view has
 * no background of its own (#204).
 */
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
      body: `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><style>body { background: light-dark(#ffffff, #262624); }</style><title>Host</title></head><body><main><script>${hostScript}</script></main></body></html>`,
    }),
  );
  await page.goto(`${HOST}/`);
}

/**
 * scanSchemes for the view. axe checks each frame alone: behind a
 * transparent frame, it reads white. Thus paint the chat surface of the
 * host in the frame for the scan only.
 */
async function scanView(page: Page, screen: string) {
  const frame = viewFrame(page);
  await frame.evaluate(() => {
    document.documentElement.style.background = "light-dark(#ffffff, #262624)";
  });
  await scanSchemes(page, screen);
  await frame.evaluate(() => {
    document.documentElement.style.background = "";
  });
}

/** The frame of the view. */
function viewFrame(page: Page) {
  const frame = page.frames().find((f) => f !== page.mainFrame());
  if (!frame) throw new Error("The view has no frame");
  return frame;
}

/** Calls a tool as Claude does, and gives the view its result. */
async function showTool(
  page: Page,
  token: string,
  name: string,
  args: Record<string, unknown>,
  options: {
    fullscreen?: boolean;
    startFullscreen?: boolean;
    sameOrigin?: boolean;
    hostName?: string;
    refuseMessages?: boolean;
  } = {},
) {
  const res = await mcpCall(page.request, token, "tools/call", {
    name,
    arguments: args,
  });
  const { result } = (await res.json()) as { result: unknown };
  // The host gives the tool name, as Claude does (toolInfo, #206).
  await page.evaluate(([html, r, o]) => window.startView(html, r as never, o), [
    VIEW_HTML,
    result,
    { ...options, tool: name },
  ] as const);
  return page.frameLocator("iframe").last();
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
  await scanView(page, "MCP view");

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

  // A tap in the view is a change of the person, as in the app (#222): no
  // "using Claude".
  for (const item of await items()) {
    if (item.name === "Sourdough") continue;
    expect([item.name, item.updatedVia, item.updatedAgent ?? null]).toEqual([
      item.name,
      "app",
      null,
    ]);
  }
});

test("a tap on a list in the index asks Claude for it (#204)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Index ${randomUUID().slice(0, 8)}`;
  await pushLists(page.request, [{ name, items: ["Apples"] }]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "list_lists", {});

  await expect(
    view.getByRole("heading", { level: 1, name: t.heading }),
  ).toBeVisible();
  // The line of the app: the name of the one item (#204).
  const row = view.getByRole("button", { name: `${name} Apples` });
  await row.click();
  await expect
    .poll(() => page.evaluate(() => window.sentMessages))
    .toEqual([t.showList(name)]);
  // No drill-in: the index stays.
  await expect(
    view.getByRole("heading", { level: 1, name: t.heading }),
  ).toBeVisible();
});

test("in full screen, a tap on a list opens it in the view (entry point)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Entry ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [
    { name, items: ["Apples", "Bread"] },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  // The entry point: list_lists with {}, in full screen.
  const view = await showTool(
    page,
    accessToken,
    "list_lists",
    {},
    { startFullscreen: true },
  );

  await view.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(view.getByRole("heading", { level: 1, name })).toBeVisible();
  const back = view.getByRole("button", { name: t.backToLists });
  await expect(back).toBeVisible();
  await scanView(page, "MCP view, list from the index");

  // A tap writes as in the app.
  await view.getByRole("checkbox", { name: t.check("Apples") }).click();
  await expect
    .poll(
      async () =>
        (await pullAll(page.request)).items.find(
          (i) => i.listId === listId && i.name === "Apples",
        )?.checked,
    )
    .toBe(true);

  // Back to the index, with the new line: only Bread is left to get.
  await back.click();
  await expect(
    view.getByRole("heading", { level: 1, name: t.heading }),
  ).toBeVisible();
  await expect(
    view.getByRole("button", { name: `${name} Bread` }),
  ).toBeVisible();
  // No chat message: the navigation stayed in the view.
  expect(await page.evaluate(() => window.sentMessages)).toEqual([]);
});

test("the view names a known host, and no assistant for another host (#230)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Host ${randomUUID().slice(0, 8)}`;
  await pushLists(page.request, [{ name, items: ["Apples"] }]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);

  for (const [hostName, agent] of [
    ["Claude", copy.agents.claude],
    ["e2e-host", null],
  ] as const) {
    const view = await showTool(
      page,
      accessToken,
      "list_lists",
      {},
      {
        hostName,
        refuseMessages: true,
      },
    );
    await view.getByRole("button", { name: `${name} Apples` }).click();
    await expect(view.getByRole("alert")).toContainText(t.messageFailed(agent));
  }
});

/** The names of 10 items, in the order that the view shows them. */
const MANY = Array.from({ length: 10 }, (_, i) => `Item ${i + 1}`);

test("a long list shows its first items inline (#204)", async ({
  page,
  request,
  baseURL,
}) => {
  const [listId] = await pushLists(page.request, [
    { name: `Long ${randomUUID().slice(0, 8)}`, items: MANY },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  // The host offers no full screen: the button shows the rest inline.
  const view = await showTool(page, accessToken, "get_list", {
    list: listId,
  });
  const checks = view.getByRole("checkbox");
  await expect(checks).toHaveCount(8);
  await view.getByRole("button", { name: t.showAll(10) }).click();
  await expect(checks).toHaveCount(10);
  await expect(view.getByRole("button", { name: t.showAll(10) })).toBeHidden();
});

test("a long list opens in full screen (#204)", async ({
  page,
  request,
  baseURL,
}) => {
  const [listId] = await pushLists(page.request, [
    { name: `Full ${randomUUID().slice(0, 8)}`, items: MANY },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(
    page,
    accessToken,
    "get_list",
    { list: listId },
    { fullscreen: true },
  );
  const checks = view.getByRole("checkbox");
  await expect(checks).toHaveCount(8);
  await view.getByRole("button", { name: t.showAll(10) }).click();
  await expect(checks).toHaveCount(10);
});

test("a change of the other person shows without a reload (#204)", async ({
  page,
  signedInPage,
  request,
  baseURL,
}) => {
  const name = `Live ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [{ name, items: ["Kale"] }]);
  // The view polls with a timer: the test moves the clock.
  await page.clock.install();
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "get_list", {
    list: listId,
  });
  await expect(
    view.getByRole("checkbox", { name: t.check("Kale") }),
  ).toBeVisible();

  // Haley adds an item in the app.
  const haley = await signedInPage("haley");
  await pushOps(haley.request, [
    {
      type: "addItem",
      args: { itemId: randomUUID(), listId, name: "Leeks" },
    },
  ]);
  await page.clock.fastForward(16_000);
  await expect(
    view.getByRole("checkbox", { name: t.check("Leeks") }),
  ).toBeVisible();
});

test("add_items shows the whole list (#206)", async ({
  page,
  request,
  baseURL,
}) => {
  const [listId] = await pushLists(page.request, [
    { name: `Add ${randomUUID().slice(0, 8)}`, items: ["Milk"] },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "add_items", {
    list: listId,
    items: [{ name: "Bread" }],
  });
  await expect(
    view.getByRole("checkbox", { name: t.check("Bread") }),
  ).toBeVisible();
  await expect(
    view.getByRole("checkbox", { name: t.check("Milk") }),
  ).toBeVisible();
});

test("create_list shows the new list (#206)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `New ${randomUUID().slice(0, 8)}`;
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "create_list", { name });
  await expect(view.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(view.getByText(t.empty)).toBeVisible();
  await expect(view.getByLabel(t.addLabel)).toBeVisible();
});

test("an older view of the same list steps back (#206)", async ({
  page,
  request,
  baseURL,
}) => {
  const [listId] = await pushLists(page.request, [
    { name: `Twice ${randomUUID().slice(0, 8)}`, items: ["Milk"] },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const first = await showTool(
    page,
    accessToken,
    "get_list",
    { list: listId },
    { sameOrigin: true },
  );
  await expect(
    first.getByRole("checkbox", { name: t.check("Milk") }),
  ).toBeVisible();
  await expect(first.getByText(t.superseded)).toBeHidden();

  const second = await showTool(
    page,
    accessToken,
    "add_items",
    { list: listId, items: [{ name: "Bread" }] },
    { sameOrigin: true },
  );
  await expect(
    second.getByRole("checkbox", { name: t.check("Bread") }),
  ).toBeVisible();
  const older = page.frameLocator("iframe").first();
  await expect(older.getByText(t.superseded)).toBeVisible();
  // Inert: no input on the list of the older view.
  await expect(older.locator(".content")).toHaveAttribute("inert", "");
  await expect(second.locator(".content")).not.toHaveAttribute("inert");
  await expect(second.getByText(t.superseded)).toBeHidden();
});

test("delete_items shows an undo card (#207)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Undo ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [
    { name, items: ["Milk", "Eggs"] },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "delete_items", {
    list: listId,
    items: ["Milk"],
  });
  await expect(view.getByText(t.receipt.deletedItems(1, name))).toBeVisible();
  await scanView(page, "MCP undo card");
  const live = async () =>
    (await pullAll(page.request)).items
      .filter((i) => i.listId === listId && i.deletedAt === null)
      .map((i) => i.name)
      .sort();
  expect(await live()).toEqual(["Eggs"]);

  await view.getByRole("button", { name: t.receipt.undo }).click();
  await expect(view.getByText(t.receipt.restored)).toBeVisible();
  expect(await live()).toEqual(["Eggs", "Milk"]);
  await expect
    .poll(() => page.evaluate(() => window.modelContext))
    .toContain(t.context.restoredItems(["Milk"], name));
});

test("clear_checked shows an undo card (#207)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Clear ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [
    { name, items: ["Milk", "Eggs"] },
  ]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await mcpCall(page.request, accessToken, "tools/call", {
    name: "check_items",
    arguments: { list: listId, items: ["Milk", "Eggs"] },
  });
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "clear_checked", {
    list: listId,
  });
  await expect(view.getByText(t.receipt.deletedItems(2, name))).toBeVisible();
  await view.getByRole("button", { name: t.receipt.undo }).click();
  await expect(view.getByText(t.receipt.restored)).toBeVisible();
  const items = (await pullAll(page.request)).items.filter(
    (i) => i.listId === listId && i.deletedAt === null,
  );
  expect(items.map((i) => i.name).sort()).toEqual(["Eggs", "Milk"]);
});

test("delete_list shows an undo card (#207)", async ({
  page,
  request,
  baseURL,
}) => {
  const name = `Gone ${randomUUID().slice(0, 8)}`;
  const [listId] = await pushLists(page.request, [{ name, items: ["Milk"] }]);
  const { accessToken } = await connectClient(page, request, baseURL!);
  await openHost(page, accessToken);
  const view = await showTool(page, accessToken, "delete_list", {
    list: listId,
  });
  await expect(view.getByText(t.receipt.deletedList(name, 1))).toBeVisible();
  await view.getByRole("button", { name: t.receipt.undo }).click();
  await expect(view.getByText(t.receipt.restored)).toBeVisible();
  const list = (await pullAll(page.request)).lists.find((l) => l.id === listId);
  expect(list?.deletedAt).toBeNull();

  // A second undo of the same delete: it is back already.
  const again = await showTool(page, accessToken, "delete_list", {
    list: listId,
  });
  await mcpCall(page.request, accessToken, "tools/call", {
    name: "restore_list",
    arguments: { list: listId },
  });
  await again.getByRole("button", { name: t.receipt.undo }).click();
  await expect(again.getByText(t.receipt.alreadyBack)).toBeVisible();
});
