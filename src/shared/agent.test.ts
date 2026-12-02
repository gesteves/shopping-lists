import { describe, expect, it } from "vitest";
import { agentOfName } from "./agent";

describe("agentOfName", () => {
  it("finds Claude and ChatGPT in a name", () => {
    expect(agentOfName("Claude")).toBe("claude");
    expect(agentOfName("claude-ai")).toBe("claude");
    expect(agentOfName("Anthropic Desktop")).toBe("claude");
    expect(agentOfName("ChatGPT")).toBe("chatgpt");
    expect(agentOfName("openai-mcp")).toBe("chatgpt");
    expect(agentOfName("Codex")).toBe("chatgpt");
  });

  it("gives null for an unknown name or no name", () => {
    expect(agentOfName("e2e-host")).toBeNull();
    expect(agentOfName("")).toBeNull();
    expect(agentOfName(null)).toBeNull();
    expect(agentOfName(undefined)).toBeNull();
  });
});
