// MCP changes in the app (#19): a change that Claude makes for one person
// appears live for the other person, marked "via Claude".
import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "./fixtures";
import { copy } from "../src/copy";
import { connectClient, itemAction, mcpCall, openNewList } from "./helpers";

/** Calls a tool, and checks that it worked. */
async function callTool(
  request: APIRequestContext,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await mcpCall(request, token, "tools/call", {
    name,
    arguments: args,
  });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    result: { isError?: boolean; structuredContent: unknown };
  };
  expect(body.result.isError).toBeFalsy();
  return body.result.structuredContent;
}

// The browser does not change the result: desktop only. Live updates in
// the app on both browsers: e2e/realtime.spec.ts.
test(
  "a change through Claude appears live, marked via Claude",
  { tag: "@once" },
  async ({ page, signedInPage, request, baseURL }) => {
    // Emily has the list open. It is on the server, so Claude can find it.
    const list = `MCP ${randomUUID().slice(0, 8)}`;
    await openNewList(page, list);

    // Haley asks their Claude to add two items.
    const haley = await signedInPage("haley");
    const { accessToken } = await connectClient(haley, request, baseURL!);
    await callTool(request, accessToken, "add_items", {
      list: list.toLowerCase(),
      items: [{ name: "Oat milk" }, { name: "Eggs", quantity: 12 }],
    });

    // Emily sees them without a reload, marked via Claude.
    const oat = page.getByRole("checkbox", { name: /^Oat milk\b/ });
    await expect(oat).toBeVisible({ timeout: 5_000 });
    await expect(page.getByRole("checkbox", { name: /^Eggs\b/ })).toBeVisible();
    await itemAction(page, "Oat milk", copy.item.edit);
    await expect(
      page.getByText(
        copy.item.updated(copy.people.viaClaude("Haley"), copy.time.justNow),
        { exact: true },
      ),
    ).toBeVisible();
  },
);
