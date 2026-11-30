import { describe, expect, it } from "vitest";
import { agentOf, agentOfClient } from "./agent";

const client = (
  clientId: string,
  redirectUris: unknown = [],
  name: string | null = null,
) => ({ clientId, redirectUris, name });

describe("agentOfClient (#222)", () => {
  it("knows a CIMD client from the host of its client ID", () => {
    expect(
      agentOfClient(
        client("https://claude.ai/oauth/mcp-oauth-client-metadata"),
      ),
    ).toBe("claude");
    expect(
      agentOfClient(
        client("https://claude.ai/oauth/claude-code-client-metadata", [
          "http://localhost/callback",
        ]),
      ),
    ).toBe("claude");
    expect(agentOfClient(client("https://chatgpt.com/oauth/client.json"))).toBe(
      "chatgpt",
    );
    expect(
      agentOfClient(client("https://chatgpt.com/oauth/abc123/client.json")),
    ).toBe("chatgpt");
    expect(agentOfClient(client("https://auth.openai.com/client.json"))).toBe(
      "chatgpt",
    );
  });

  it("does not trust a host that only ends with the same letters", () => {
    expect(
      agentOfClient(client("https://notclaude.ai/client.json", [], "Tool")),
    ).toBeNull();
    expect(
      agentOfClient(client("http://claude.ai/client.json", [], "Tool")),
    ).toBeNull();
  });

  it("knows a DCR client from its redirect hosts", () => {
    expect(
      agentOfClient(
        client("random-id", ["https://claude.ai/api/mcp/auth_callback"]),
      ),
    ).toBe("claude");
    expect(
      agentOfClient(
        client("random-id", [
          "https://chatgpt.com/connector_platform_oauth_redirect",
        ]),
      ),
    ).toBe("chatgpt");
  });

  it("needs each redirect to go to the same agent", () => {
    expect(
      agentOfClient(
        client("random-id", [
          "https://claude.ai/api/mcp/auth_callback",
          "https://example.com/callback",
        ]),
      ),
    ).toBeNull();
  });

  it("uses the name of the client last", () => {
    expect(
      agentOfClient(
        client("random-id", ["http://localhost/cb"], "Claude Code (lists)"),
      ),
    ).toBe("claude");
    expect(
      agentOfClient(client("random-id", ["http://127.0.0.1/cb"], "Codex")),
    ).toBe("chatgpt");
    expect(
      agentOfClient(client("random-id", ["http://localhost/cb"], "Cursor")),
    ).toBeNull();
    expect(agentOfClient(client("random-id", "not a list", null))).toBeNull();
  });

  it("trusts the client ID before the name", () => {
    expect(
      agentOfClient(
        client("https://chatgpt.com/oauth/client.json", [], "Claude"),
      ),
    ).toBe("chatgpt");
  });
});

describe("agentOf", () => {
  it("uses the OAuth client, then the clientInfo name, else ai", () => {
    expect(agentOf("chatgpt", "claude-ai")).toBe("chatgpt");
    expect(agentOf(null, "Anthropic/ClaudeAI")).toBe("claude");
    expect(agentOf(null, "claude-code")).toBe("claude");
    expect(agentOf(null, "openai-mcp")).toBe("chatgpt");
    expect(agentOf(null, "some-client")).toBe("ai");
    expect(agentOf(null)).toBe("ai");
  });
});
