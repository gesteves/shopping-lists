// The kind of MCP client of a call (#222): Claude, ChatGPT, or another AI.
// The app shows it: "Sam added eggs using Claude". See "Agent edits" in
// docs/PLAN.md.
//
// The order of the checks:
// 1. The client ID host. A CIMD client ID is the https URL of its metadata
//    document, thus a client cannot fake it.
// 2. The redirect hosts. The authorization code goes only there, thus a
//    client cannot fake them.
// 3. The name that the client gives: the OAuth client name, else the MCP
//    clientInfo name. Any client can give any name, thus it is a label
//    only. Never use the agent for a security decision.
import type { Agent } from "@/shared/ops";

/** The hosts of each agent. A subdomain matches too. */
const HOSTS: Record<Exclude<Agent, "ai">, readonly string[]> = {
  claude: ["claude.ai", "claude.com", "anthropic.com"],
  chatgpt: ["chatgpt.com", "openai.com"],
};

/** The names of each agent. Codex is an OpenAI app. */
const NAMES: Record<Exclude<Agent, "ai">, RegExp> = {
  claude: /claude|anthropic/i,
  chatgpt: /chatgpt|openai|codex/i,
};

const KNOWN = Object.keys(HOSTS) as Exclude<Agent, "ai">[];

/** The agent of an https URL, from its host. */
function agentOfUrl(value: string): Agent | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  return (
    KNOWN.find((agent) =>
      HOSTS[agent].some((h) => host === h || host.endsWith(`.${h}`)),
    ) ?? null
  );
}

/** The agent of a name, or null. */
function agentOfName(name: string | null | undefined): Agent | null {
  if (!name) return null;
  return KNOWN.find((agent) => NAMES[agent].test(name)) ?? null;
}

/** The OAuth client of a token, as the `oauth_clients` row has it. */
export interface ClientRecord {
  clientId: string;
  redirectUris: unknown;
  name: string | null;
}

/** The agent from the OAuth client only (checks 1 to 3, without clientInfo). */
export function agentOfClient(client: ClientRecord): Agent | null {
  const byId = agentOfUrl(client.clientId);
  if (byId) return byId;
  const uris = Array.isArray(client.redirectUris)
    ? client.redirectUris.filter((u): u is string => typeof u === "string")
    : [];
  // Each redirect must go to the hosts of the same agent.
  const byRedirect = uris.map(agentOfUrl);
  const first = byRedirect[0];
  if (first && byRedirect.every((a) => a === first)) return first;
  return agentOfName(client.name);
}

/**
 * The agent of a call. `known` is the result of agentOfClient (null if the
 * client is not known); `clientInfoName` is the MCP clientInfo name of the
 * request. "ai" if no check matches.
 */
export function agentOf(
  known: Agent | null,
  clientInfoName?: string | null,
): Agent {
  return known ?? agentOfName(clientInfoName) ?? "ai";
}
