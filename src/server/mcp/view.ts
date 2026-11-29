// The list view for MCP Apps (#204). get_list and list_lists point to this
// resource (`_meta.ui.resourceUri`). A host that supports MCP Apps shows it
// in a frame; another client reads only the text. See "MCP Apps" in
// docs/PLAN.md.
import "server-only";
import {
  RESOURCE_MIME_TYPE,
  RESOURCE_URI_META_KEY,
  registerAppResource,
} from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import { log } from "../log";
import { VIEW_HTML } from "./generated/view-html";
import type { ToolContext } from "./tools";

export const VIEW_URI = "ui://shopping-lists/lists.html";

/**
 * The `_meta` of a view tool: `ui.resourceUri`, and the old flat key for
 * older hosts (as registerAppTool of the SDK sets them).
 */
export const VIEW_TOOL_META = {
  ui: { resourceUri: VIEW_URI },
  [RESOURCE_URI_META_KEY]: VIEW_URI,
};

/** Registers the view resource for one caller. */
export function registerView(server: McpServer, ctx: ToolContext) {
  registerAppResource(
    server,
    "Shopping list view",
    VIEW_URI,
    {
      description:
        "An interactive view of a shopping list, or of all the lists, for get_list and list_lists.",
    },
    () => {
      log.debug("mcp", "resource", { user: ctx.userId, client: ctx.clientId });
      return {
        contents: [
          {
            uri: VIEW_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: VIEW_HTML,
            // The view makes no network calls of its own: the host sends
            // its tool calls. Thus no CSP domains.
            _meta: { ui: { prefersBorder: true } },
          },
        ],
      };
    },
  );
}
