import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";
import { copy } from "../src/copy";
import { gotoReady, settled } from "./helpers";

const META = /<meta name="color-scheme" content="light dark"\s*\/?>/;

function colors(page: Page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { background: style.backgroundColor, text: style.color };
  });
}

test(
  "the server-rendered HTML declares light and dark",
  { tag: "@once" },
  async ({ page, request }) => {
    const signIn = await request.get("/sign-in");
    expect(await signIn.text()).toMatch(META);

    // Signed in: the cookies of the page.
    const home = await page.request.get("/");
    expect(home.url()).not.toContain("/sign-in");
    const html = await home.text();
    expect(html).toMatch(META);
    // One theme color for each scheme.
    expect(html).toMatch(
      /name="theme-color"[^>]*media="\(prefers-color-scheme: light\)"|media="\(prefers-color-scheme: light\)"[^>]*name="theme-color"/,
    );
    expect(html).toMatch(/media="\(prefers-color-scheme: dark\)"/);
  },
);

test.describe("signed out", () => {
  test.use({ user: null });

  test("light and dark have different colors and pass the contrast scan", async ({
    page,
    signedInPage,
  }, testInfo) => {
    const seen: Record<string, { background: string; text: string }> = {};
    // The sign-in page loads (signed out).
    await gotoReady(page, "/sign-in");
    await expect(page).toHaveTitle(copy.app.pageTitle(copy.signIn.title));
    await expect(
      page.getByRole("heading", { name: copy.app.name }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: copy.signIn.button }),
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );

    const emily = await signedInPage("emily");
    for (const route of ["sign-in", "home", "sections"] as const) {
      const shown = route === "sign-in" ? page : emily;
      if (route === "home") await gotoReady(emily, "/");
      if (route === "sections") {
        // The section editor, with its rows.
        await gotoReady(emily, "/settings/sections");
        await emily.getByRole("list", { name: copy.sections.title }).waitFor();
      }
      for (const colorScheme of ["light", "dark"] as const) {
        await shown.emulateMedia({ colorScheme });
        // Wait for the color transitions of the change.
        await settled(shown);
        const now = await colors(shown);
        if (route === "sign-in") seen[colorScheme] = now;
        expect(
          await shown.evaluate(
            () => getComputedStyle(document.documentElement).colorScheme,
          ),
        ).toBe("light dark");

        const scan = await new AxeBuilder({ page: shown })
          .withTags(["wcag2a", "wcag2aa"])
          .analyze();
        expect(
          scan.violations.filter((v) => v.id === "color-contrast"),
          `${colorScheme} ${route}`,
        ).toEqual([]);

        const shot = testInfo.outputPath(`${route}-${colorScheme}.png`);
        // Not the full page: the list page can get long. On the phone (3x),
        // it was more than the limit of 32767 pixels.
        await shown.screenshot({ path: shot });
        await testInfo.attach(`${route}-${colorScheme}`, {
          path: shot,
          contentType: "image/png",
        });
      }
    }
    expect(seen.light.background).not.toBe(seen.dark.background);
    expect(seen.light.text).not.toBe(seen.dark.text);
  });
});
