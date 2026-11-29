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
    startView: (html: string, result: ToolResult) => Promise<void>;
  }
}

window.modelContext = "";
window.openedLinks = [];

window.startView = async (html, result) => {
  const frame = document.createElement("iframe");
  frame.title = "View";
  frame.sandbox.add("allow-scripts");
  frame.style.cssText = "width: 100%; height: 640px; border: 0";
  document.body.append(frame);

  const bridge = new AppBridge(
    null,
    { name: "e2e-host", version: "1.0.0" },
    { serverTools: {}, openLinks: {}, updateModelContext: { text: {} } },
    { hostContext: { platform: "web", displayMode: "inline" } },
  );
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
