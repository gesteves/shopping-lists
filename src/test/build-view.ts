// Vitest global setup: the MCP server imports the list view (#204), a file
// that `npm run assets` makes. Make it if it is not there, thus `npm test`
// works on a clean checkout.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

export default function setup() {
  if (existsSync("src/server/mcp/generated/view-html.ts")) return;
  execFileSync(process.execPath, ["scripts/build-mcp-app.mjs"], {
    stdio: "inherit",
  });
}
