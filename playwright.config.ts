import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // Each worker starts its own server and database (e2e/fixtures.ts, #174).
  // E2E_WORKERS sets the number. CI: the runner has 4 vCPU. 3 workers was
  // as fast as 4 on desktop and faster on mobile (#174).
  workers: process.env.E2E_WORKERS
    ? Number(process.env.E2E_WORKERS)
    : process.env.CI
      ? 3
      : undefined,
  // Make the build one time. The test servers start from it.
  globalSetup: "./e2e/global-setup.ts",
  // CI uploads the HTML report when a test fails or is flaky. The JSON
  // report tells CI which.
  reporter: process.env.CI
    ? [
        ["github"],
        ["html", { open: "never" }],
        ["json", { outputFile: "playwright-results.json" }],
      ]
    : "list",
  // Show the slow tests at the end of the run.
  reportSlowTests: { max: 10, threshold: 15_000 },
  // No service worker by default (#176): each new page downloads the
  // precache. e2e/pwa.spec.ts allows it: only its tests need the worker.
  use: { trace: "on-first-retry", serviceWorkers: "block" },
  projects: [
    // A test with the tag "@once" does not use a browser in a way that
    // changes the result (for example, it only uses `request`). It runs on
    // desktop only.
    {
      name: "mobile",
      use: { ...devices["iPhone 15"] },
      grepInvert: /@once/,
    },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
  ],
});
