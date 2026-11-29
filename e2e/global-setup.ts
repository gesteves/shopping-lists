// Make the production build one time for the run (#174). Each worker starts
// its own server from it (e2e/fixtures.ts). E2E_NO_BUILD=1 uses the last
// build: CI builds in its own step.
import { execSync } from "node:child_process";

export default function globalSetup() {
  if (process.env.E2E_NO_BUILD) return;
  execSync("npm run build", { stdio: "inherit" });
}
