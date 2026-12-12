// The MCP server (#19): the official SDK serves spec 2026-07-28 statelessly,
// and 2025-era clients (`initialize`) from the same factory. See "MCP" in
// docs/PLAN.md.
import "server-only";
import {
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  McpServer,
  originValidationResponse,
  requireScopes,
  type AuthInfo,
} from "@modelcontextprotocol/server";
import type { Db } from "@/db/client";
import type { Auth } from "@/lib/auth";
import { appOrigin, mcpResource } from "@/lib/oauth";
import { prompts } from "@/prompts";
import { isAdmin } from "../admins";
import { elapsed, log } from "../log";
import type { Agent } from "@/shared/ops";
import { agentOf } from "./agent";
import { isLoggedRefusal, withMcpAuth } from "./auth";
import { SECTION_HINTS_MAX } from "@/shared/sections";
import {
  SECTIONS_PER_CALL,
  TOOLS,
  ToolError,
  runTool,
  type ToolContext,
  type ToolDef,
} from "./tools";
import { SERVER_ICON } from "./icon";
import { portable } from "./portable";
import {
  APP_ONLY_TOOL_META,
  ENTRY_POINT_META,
  registerView,
  VIEW_TOOL_META,
} from "./view";

export const SERVER_INFO = {
  name: "shopping-lists",
  version: "1.0.0",
  icons: [SERVER_ICON],
};

/** The text of an unexpected error. The model can try again. */
export const UNEXPECTED_ERROR =
  "The server had an unexpected error. Try again later.";

/**
 * AuthInfo.extra: the token owner, and the agent of the OAuth client (#222),
 * from src/server/mcp/auth.ts.
 */
export interface McpAuthExtra {
  userId: string;
  clientAgent: Agent | null;
}

function extraOf(authInfo: AuthInfo | undefined): McpAuthExtra {
  const extra = authInfo?.extra as McpAuthExtra | undefined;
  if (!extra?.userId) throw new Error("The MCP handler needs a verified user");
  return extra;
}

/** The MCP clientInfo name of a 2026-07-28 request, if it has one. */
function clientInfoName(meta: unknown): string | undefined {
  if (typeof meta !== "object" || meta === null) return undefined;
  const info = (meta as Record<string, unknown>)[CLIENT_INFO_META_KEY];
  if (typeof info !== "object" || info === null) return undefined;
  const name = (info as Record<string, unknown>).name;
  return typeof name === "string" ? name : undefined;
}

/**
 * The most array elements and object members in the arguments of one tool
 * call (the SDK counts them). It must be at least the count of the largest
 * input that a schema accepts (#178). That is update_sections: 2 members
 * (sections, idempotency_key), and 50 entries, each with 5 members and 3
 * lists of 40 hints: 2 + 50 × (1 + 5 + 3 × 40) = 6302. add_items is 603.
 */
export const MAX_TOOL_INPUT_ELEMENTS =
  2 + SECTIONS_PER_CALL * (1 + 5 + 3 * SECTION_HINTS_MAX);

/**
 * The cache time of `tools/list`, `server/discover`, and the view resource
 * (#204). The tool list, the instructions, and the view change with a
 * deploy; the tool list also changes when a user becomes an admin or stops
 * being one (#201). A reconnect of the connector also shows it.
 */
export const MCP_CACHE_TTL_MS = 5 * 60_000;

/**
 * A server for one request and one caller. An admin-only tool is not
 * registered for another user (#201): a call to it fails as an unknown tool.
 */
export function buildMcpServer(ctx: ToolContext): McpServer {
  const admin = isAdmin(ctx.userId, ctx.db);
  const server = new McpServer(SERVER_INFO, {
    instructions: prompts.mcpInstructions(admin),
    cacheHints: {
      "tools/list": { ttlMs: MCP_CACHE_TTL_MS, cacheScope: "private" },
      "server/discover": { ttlMs: MCP_CACHE_TTL_MS, cacheScope: "private" },
      "resources/list": { ttlMs: MCP_CACHE_TTL_MS, cacheScope: "private" },
      "resources/read": { ttlMs: MCP_CACHE_TTL_MS, cacheScope: "private" },
    },
    maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS,
  });

  for (const tool of TOOLS as readonly ToolDef[]) {
    if (tool.adminOnly && !admin) continue;
    register(server, ctx, tool);
  }
  registerView(server, ctx);
  return server;
}

function register(server: McpServer, ctx: ToolContext, tool: ToolDef) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      // No `type` arrays in the JSON Schema: see portable.ts (#204).
      inputSchema: portable(tool.input),
      outputSchema: portable(tool.output),
      annotations: { ...tool.annotations, openWorldHint: false },
      // 403 insufficient_scope before the tool runs.
      scopeChallenge: requireScopes(tool.scope),
      // A host that supports MCP Apps shows the list view (#204). The entry
      // point lets a person open it from the Artifacts page of Claude.
      ...(tool.view
        ? {
            _meta: {
              ...VIEW_TOOL_META,
              ...(tool.entryPoint ? ENTRY_POINT_META : {}),
            },
          }
        : {}),
      // A tool for the view only, hidden from Claude (#204).
      ...(tool.appOnly ? { _meta: APP_ONLY_TOOL_META } : {}),
    },
    // The SDK checks the arguments with inputSchema, and the result with
    // outputSchema. The text block has the same JSON, for older clients.
    async (args, extra) => {
      const started = performance.now();
      // The agent of this call (#222): the OAuth client first, then the
      // clientInfo of the request.
      const call: ToolContext = {
        ...ctx,
        agent: agentOf(
          ctx.clientAgent ?? null,
          clientInfoName(extra.mcpReq.envelope),
        ),
      };
      // One line for each tool call (#147). Never the arguments or the
      // output: they have names.
      const fields = () => ({
        tool: tool.name,
        user: ctx.userId,
        client: ctx.clientId,
        ms: elapsed(started),
      });
      try {
        const out = runTool(call, tool, args);
        // The view polls an app-only tool (#204): routine traffic. A write
        // of the view (#222) is not.
        const routine = tool.appOnly && tool.scope === "lists:read";
        log[routine ? "debug" : "info"]("mcp", "call", {
          ...fields(),
          result: "ok",
        });
        return {
          content: [{ type: "text", text: JSON.stringify(out) }],
          structuredContent: out,
        };
      } catch (error) {
        if (error instanceof ToolError) {
          // The message quotes list and item names: not in the log.
          log.info("mcp", "call", { ...fields(), result: "tool_error" });
          return {
            content: [{ type: "text", text: error.message }],
            isError: true,
          };
        }
        // Not a business error: keep the detail in the log only. The
        // message can tell about the database or the code.
        log.error("mcp", "call", { ...fields(), result: "error" }, error);
        return {
          content: [{ type: "text", text: UNEXPECTED_ERROR }],
          isError: true,
        };
      }
    },
  );
}

/**
 * The largest request body, in bytes. The SDK default is 4 MiB. The largest
 * call (add_items with 100 items of normal text at the name and notes
 * limits) is less than 1 MiB.
 */
export const MAX_MCP_BODY_BYTES = 1_048_576;

/** The HTTP handler. Give it a verified AuthInfo with McpAuthExtra. */
export function createHandler(deps: { db: () => Db }) {
  // The default response mode gives JSON: the tools send no progress
  // notifications, thus no response becomes an SSE stream.
  return createMcpHandler(
    ({ authInfo }) =>
      buildMcpServer({
        db: deps.db(),
        userId: extraOf(authInfo).userId,
        clientId: authInfo?.clientId,
        clientAgent: extraOf(authInfo).clientAgent,
      }),
    { maxRequestBodySize: MAX_MCP_BODY_BYTES },
  );
}

type Env = Record<string, string | undefined>;

/**
 * The hosts that can send an `Origin` header. A request without `Origin`
 * (a server-side client) passes. The spec says 403 for any other origin.
 */
export function allowedOriginHosts(env: Env = process.env): string[] {
  return [new URL(appOrigin(env)).hostname, "claude.ai", "claude.com"];
}

/**
 * POST /mcp: the Origin check, the token checks (withMcpAuth), then the SDK
 * handler with the caller as AuthInfo.
 */
export function createMcpRoute(deps: {
  auth: () => Auth;
  db: () => Db;
  env?: Env;
}) {
  const env = deps.env ?? process.env;
  const handler = createHandler(deps);
  const guarded = withMcpAuth(deps, (request, caller) => {
    const token =
      request.headers.get("authorization")?.replace(/^\S+\s+/, "") ?? "";
    const authInfo: AuthInfo = {
      token,
      clientId: caller.clientId,
      scopes: [...caller.scopes],
      resource: new URL(mcpResource(env)),
      resourceMetadataUrl: `${appOrigin(env)}/.well-known/oauth-protected-resource/mcp`,
      extra: {
        userId: caller.userId,
        clientAgent: caller.clientAgent,
      } satisfies McpAuthExtra,
    };
    return handler.fetch(request, { authInfo });
  });
  return async (request: Request) => {
    const refused = originValidationResponse(request, allowedOriginHosts(env));
    if (refused) {
      log.warn("mcp", "refused", { status: refused.status, reason: "origin" });
      return refused;
    }
    const response = await guarded(request);
    if (response.status === 401 && !isLoggedRefusal(response)) {
      // A missing, expired, or bad token. An expired token is routine: the
      // client refreshes it.
      log.debug("mcp", "refused", { status: 401, reason: "token" });
    } else if (response.status === 403) {
      log.warn("mcp", "refused", { status: 403, reason: "insufficient_scope" });
    }
    return response;
  };
}
