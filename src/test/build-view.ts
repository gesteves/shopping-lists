// Vitest global setup: the MCP server imports the list view (#204), a file
// that `npm run assets` makes. Make it again at each run (about 1 s): an
// old view fails the tests of the resource, or passes them for the wrong
// page.
import { execFileSync } from "node:child_process";

export default function setup() {
  execFileSync(process.execPath, ["scripts/build-mcp-app.mjs"], {
    stdio: "ignore",
  });
}
