// Each spec imports `test` and `expect` from this file (#174). A
// worker-scoped fixture starts one app server with its own database for each
// Playwright worker, and gives its URL to the tests as `baseURL`.
import { test as base } from "@playwright/test";
import {
  E2E_BASE_PORT,
  e2eDatabasePath,
  startServer,
  type E2eServer,
} from "./server";

export { expect } from "@playwright/test";
export type { Page, Locator, APIRequestContext } from "@playwright/test";
export { E2E_ALLOWED_EMAIL, E2E_SECOND_EMAIL } from "./server";

export const test = base.extend<
  { databasePath: string },
  { server: E2eServer }
>({
  server: [
    async ({}, provide, workerInfo) => {
      // A worker that starts again after a failure has the same
      // parallelIndex. It gets a new database.
      const index = workerInfo.parallelIndex;
      const server = await startServer(
        E2E_BASE_PORT + index,
        e2eDatabasePath(index),
      );
      try {
        await provide(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker", timeout: 90_000 },
  ],
  baseURL: async ({ server }, provide) => provide(server.url),
  databasePath: async ({ server }, provide) => provide(server.databasePath),
});
