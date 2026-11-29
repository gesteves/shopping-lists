import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { copy } from "@/copy";
import { ConnectedApps } from "./connected-apps";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("../../actions", () => ({ disconnectApp: vi.fn() }));

const HOUR = 60 * 60_000;

describe("ConnectedApps", () => {
  it("renders no relative time on the server (#184)", () => {
    // The server has its own clock and time zone: a time in the HTML gives
    // a hydration mismatch. The time shows after mount.
    const html = renderToString(
      <ConnectedApps
        apps={[
          {
            clientId: "c1",
            name: "Claude",
            host: "claude.example",
            scopes: [],
            connectedAt: Date.now() - 3 * HOUR,
            lastUsedAt: Date.now() - HOUR,
          },
        ]}
        mcpUrl="https://lists.example/mcp"
      />,
    );
    expect(html).toContain("claude.example");
    expect(html).not.toContain("hr. ago");
    expect(html).not.toContain(copy.time.justNow);
  });
});
