// A small MCP Apps host for e2e/mcp-app.spec.ts (#204). It runs in the
// browser: the spec bundles it with esbuild. It shows the view in a
// sandboxed frame, as Claude does, and sends each tool call of the view to
// the test (window.hostCallTool), which sends it to /mcp with a token.
import {
  AppBridge,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";

interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

declare global {
  interface Window {
    hostCallTool: (
      name: string,
      args: Record<string, unknown>,
    ) => Promise<ToolResult>;
    /** The text of the last model context of the view. */
    modelContext: string;
    /** The URLs that the view asked the host to open. */
    openedLinks: string[];
    /** The chat messages that the view sent (#204). */
    sentMessages: string[];
    /**
     * Shows the view. With `fullscreen`, the host offers full screen and
     * gives it when the view asks (#204). With `startFullscreen`, the view
     * starts in full screen, as from the entry point on the web. `hostName` is the name of the
     * host (default "e2e-host", #230). With `refuseMessages`, the host
     * refuses each chat message.
     */
    startView: (
      html: string,
      result: ToolResult,
      options?: {
        fullscreen?: boolean;
        startFullscreen?: boolean;
        tool?: string;
        sameOrigin?: boolean;
        hostName?: string;
        refuseMessages?: boolean;
      },
    ) => Promise<void>;
  }
}

window.modelContext = "";
window.openedLinks = [];
window.sentMessages = [];

let calls = 0;

window.startView = async (html, result, given = {}) => {
  const options = {
    ...given,
    fullscreen: given.fullscreen || given.startFullscreen,
  };
  calls += 1;
  const frame = document.createElement("iframe");
  frame.title = "View";
  frame.sandbox.add("allow-scripts");
  // As in Claude, the views of one connector can share an origin (#206).
  if (options.sameOrigin) frame.sandbox.add("allow-same-origin");
  frame.style.cssText = "width: 100%; height: 640px; border: 0";
  document.body.append(frame);

  const bridge = new AppBridge(
    null,
    { name: options.hostName ?? "e2e-host", version: "1.0.0" },
    { serverTools: {}, openLinks: {}, updateModelContext: { text: {} } },
    {
      hostContext: {
        platform: "web",
        displayMode: options.startFullscreen ? "fullscreen" : "inline",
        ...(options.tool && {
          toolInfo: {
            id: calls,
            tool: { name: options.tool, inputSchema: { type: "object" } },
          },
        }),
        availableDisplayModes: options.fullscreen
          ? ["inline", "fullscreen"]
          : ["inline"],
      },
    },
  );
  bridge.onrequestdisplaymode = async ({ mode }) => {
    if (!options.fullscreen) return { mode: "inline" };
    bridge.sendHostContextChange({ displayMode: mode });
    return { mode };
  };
  bridge.onmessage = async (params) => {
    if (options.refuseMessages) return { isError: true };
    for (const block of params.content) {
      if (block.type === "text") window.sentMessages.push(block.text);
    }
    return {};
  };
  bridge.oncalltool = async (params) =>
    window.hostCallTool(params.name, params.arguments ?? {}) as never;
  bridge.onopenlink = async ({ url }) => {
    window.openedLinks.push(url);
    return {};
  };
  bridge.onupdatemodelcontext = async (params) => {
    const text = params.content?.find((c) => c.type === "text");
    window.modelContext = text && "text" in text ? text.text : "";
    return {};
  };
  const initialized = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve();
  });
  // The window of the frame stays the same after the page loads in it.
  await bridge.connect(
    new PostMessageTransport(frame.contentWindow!, frame.contentWindow!),
  );
  frame.srcdoc = html;
  await initialized;
  await bridge.sendToolResult(result as never);
};
