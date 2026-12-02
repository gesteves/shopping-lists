// The kind of MCP client from a name (#222, #230): Claude, ChatGPT, or
// null. The server uses it for a client name (src/server/mcp/agent.ts), and
// the list view for the name of its host. Any client or host can give any
// name, thus it is a label only. Never use it for a security decision.
import type { Agent } from "./ops";

/** The names of each agent. Codex is an OpenAI app. */
const NAMES: Record<Exclude<Agent, "ai">, RegExp> = {
  claude: /claude|anthropic/i,
  chatgpt: /chatgpt|openai|codex/i,
};

const KNOWN = Object.keys(NAMES) as Exclude<Agent, "ai">[];

/** The agent of a name, or null. */
export function agentOfName(
  name: string | null | undefined,
): Exclude<Agent, "ai"> | null {
  if (!name) return null;
  return KNOWN.find((agent) => NAMES[agent].test(name)) ?? null;
}
