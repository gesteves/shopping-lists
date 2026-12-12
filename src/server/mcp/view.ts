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

/** The origin of the fonts of Claude, for applyHostFonts. */
export const HOST_FONTS_ORIGIN = "https://assets.claude.ai";

/**
 * The `_meta` of a view tool: `ui.resourceUri`, and the old flat key for
 * older hosts (as registerAppTool of the SDK sets them).
 */
export const VIEW_TOOL_META = {
  ui: { resourceUri: VIEW_URI },
  [RESOURCE_URI_META_KEY]: VIEW_URI,
};

/**
 * The `_meta` of the global entry point: Claude lists the view on its
 * Artifacts page, and a person opens it there with no chat. The key comes
 * from the OpenAI MCP extensions. Claude reads it too. Add it to a view tool
 * that has only optional inputs.
 */
export const ENTRY_POINT_META = {
  "openai/ui": { entrypoints: [{ type: "global" }] },
};

/**
 * The `_meta` of a tool that only the view calls (#204). The host does not
 * show it to Claude. Another client ignores `_meta`.
 */
export const APP_ONLY_TOOL_META = {
  ui: { resourceUri: VIEW_URI, visibility: ["app"] },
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
            // Borderless: the view has no background, and the chat shows
            // through (transparent theming). The only origin is the one of
            // the fonts of Claude (applyHostFonts): the host sends the tool
            // calls of the view.
            _meta: {
              ui: {
                prefersBorder: false,
                csp: { resourceDomains: [HOST_FONTS_ORIGIN] },
              },
            },
          },
        ],
      };
    },
  );
}
