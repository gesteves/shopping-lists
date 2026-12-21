import { expect, test, type Page } from "./fixtures";
import { gotoReady, openNewList } from "./helpers";

/** Collects what the CSP of next.config.ts blocks on each page. */
async function violations(page: Page): Promise<string[]> {
  const found: string[] = [];
  await page.exposeFunction("cspViolation", (text: string) => {
    found.push(text);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as Record<string, unknown>)
        .cspViolation as (text: string) => void;
      report(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  return found;
}

test("the CSP blocks nothing that the app uses", async ({ page }) => {
  const found = await violations(page);
  await openNewList(page, "CSP");
  await gotoReady(page, "/");
  await gotoReady(page, "/settings");
  expect(found).toEqual([]);
});

test("the CSP blocks a request and a script to another host", async ({
  page,
}) => {
  const found = await violations(page);
  await gotoReady(page, "/");
  await page.evaluate(async () => {
    await fetch("https://other.example/x").catch(() => undefined);
    const script = document.createElement("script");
    script.src = "https://other.example/x.js";
    document.head.append(script);
  });
  await expect
    .poll(() => found.map((text) => text.split(" ")[0]).sort())
    .toEqual(["connect-src", "script-src-elem"]);
});
