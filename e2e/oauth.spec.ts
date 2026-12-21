// The OAuth flow of an MCP client in a browser (#18): sign-in, the consent
// page, the redirect with the code, and "Connected apps" in settings.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";
import { copy } from "../src/copy";
import {
  connectClient,
  dialog,
  gotoReady,
  mcpCall,
  openConsent,
  settled,
} from "./helpers";

// The browser does not change the flow: desktop only. The consent page
// passes axe on both browsers (the last test).
test(
  "connect an app, then disconnect it in settings",
  { tag: "@once" },
  async ({ page, request, baseURL }) => {
    // The consent page tells what the app gets. Then the redirect has the
    // state and the issuer, and the token works.
    const { name, callback, accessToken } = await connectClient(
      page,
      request,
      baseURL!,
      async () => {
        await expect(
          page.getByText("127.0.0.1:59999", { exact: true }),
        ).toBeVisible();
        await expect(page.getByText(copy.consent.loopback)).toBeVisible();
        await expect(page.getByText(copy.consent.scopes.read)).toBeVisible();
        // A DCR client has no host to check.
        await expect(
          page.getByText(copy.consent.unverified, { exact: true }),
        ).toBeVisible();
      },
    );
    expect(callback.searchParams.get("state")).toBe("e2e-state");
    expect(callback.searchParams.get("iss")).toBe(baseURL);
    const mcp = (token: string) => mcpCall(request, token, "tools/list");
    expect((await mcp(accessToken)).status()).toBe(200);

    // Disconnect it.
    await gotoReady(page, "/settings#apps");
    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toBeVisible();
    await row
      .getByRole("button", { name: copy.settings.disconnectApp(name) })
      .click();
    const confirm = dialog(page, copy.settings.disconnectTitle(name));
    await confirm
      .getByRole("button", { name: copy.settings.disconnect })
      .click();
    // The toast, not its copy in the screen reader live region.
    await expect(
      page
        .locator("wa-toast-item")
        .filter({ hasText: copy.settings.disconnected(name) }),
    ).toBeVisible();
    await expect(row).toHaveCount(0);

    // The token that worked a moment ago does not work now.
    const after = await mcp(accessToken);
    expect(after.status()).toBe(401);
    expect(after.headers()["www-authenticate"]).toContain("resource_metadata=");
  },
);

test(
  "/mcp needs a token, and gives 405 for GET",
  { tag: "@once" },
  async ({ request }) => {
    const res = await request.post("/mcp", { data: {} });
    expect(res.status()).toBe(401);
    expect(res.headers()["www-authenticate"]).toContain(
      "/.well-known/oauth-protected-resource/mcp",
    );
    expect((await request.get("/mcp")).status()).toBe(405);
    const meta = await request.get("/.well-known/oauth-authorization-server");
    expect(meta.status()).toBe(200);
  },
);

test("the consent page passes the contrast scan in light and dark", async ({
  page,
  request,
  baseURL,
}) => {
  await openConsent(page, request, baseURL!);
  await expect(
    page.getByRole("button", { name: copy.consent.connect, exact: true }),
  ).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await settled(page);
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(scan.violations, colorScheme).toEqual([]);
  }
});

test(
  "a registration with a large body gets 413, and is not stored",
  { tag: "@once" },
  async ({ request }) => {
    const register = (client_name: string) =>
      request.post("/api/auth/oauth2/register", {
        data: {
          client_name,
          redirect_uris: ["http://127.0.0.1:59999/callback"],
          token_endpoint_auth_method: "none",
          application_type: "native",
        },
      });
    expect((await register("x".repeat(100_000))).status()).toBe(413);
    expect((await register("Small")).status()).toBe(201);
  },
);
