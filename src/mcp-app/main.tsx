// The list view in Claude (MCP Apps, #204). The host shows this page in a
// frame when Claude calls get_list or list_lists. The view calls only the
// existing tools (app.callServerTool), thus each write goes through applyOps
// with via "mcp". See "MCP Apps" in docs/PLAN.md.
import type { App, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode, useCallback, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { copy } from "@/copy";
import { IndexView } from "./IndexView";
import { ListView } from "./ListView";
import {
  calls,
  viewData,
  type ToolCall,
  type ViewActions,
  type ViewData,
} from "./logic";
import "./styles.css";

const t = copy.mcpApp;

/** A failed tool call. The message is for the user. */
class CallError extends Error {}

/** The structured output of a tool call, or a CallError. */
async function run(app: App, call: ToolCall): Promise<unknown> {
  let result;
  try {
    result = await app.callServerTool(call);
  } catch {
    throw new CallError(t.failed);
  }
  if (result.isError) {
    const text = result.content?.find((c) => c.type === "text");
    throw new CallError(text && "text" in text ? text.text : t.failed);
  }
  return result.structuredContent;
}

function View() {
  const [data, setData] = useState<ViewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [host, setHost] = useState<McpUiHostContext | undefined>();
  // The host keeps only the last model context, thus send all the lines.
  const changes = useRef<string[]>([]);

  const { app, error: connectError } = useApp({
    appInfo: { name: "shopping-lists", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => {
        const next = viewData(result.structuredContent);
        if (next) setData(next);
      };
      created.onhostcontextchanged = (ctx) =>
        setHost((prev) => ({ ...created.getHostContext(), ...prev, ...ctx }));
      created.onteardown = async () => ({});
    },
  });
  useHostStyles(app, app?.getHostContext());

  const load = useCallback(
    async (call: ToolCall) => {
      if (!app) return;
      setBusy(true);
      try {
        const next = viewData(await run(app, call));
        if (next) setData(next);
        setError(null);
      } catch (e) {
        setError(e instanceof CallError ? e.message : t.loadFailed);
      } finally {
        setBusy(false);
      }
    },
    [app],
  );

  const listId = data?.mode === "list" ? data.list.list_id : null;

  const actions: ViewActions = {
    write: async (call, context) => {
      if (!app || !listId) return false;
      try {
        await run(app, call);
      } catch (e) {
        setError(e instanceof CallError ? e.message : t.failed);
        await load(calls.getList(listId));
        return false;
      }
      changes.current.push(context);
      void app
        .updateModelContext({
          content: [
            {
              type: "text",
              text: [t.context.intro, ...changes.current, t.context.outro].join(
                "\n",
              ),
            },
          ],
        })
        .catch(() => {});
      await load(calls.getList(listId));
      return true;
    },
    open: (id) => void load(calls.getList(id)),
    index: () => void load(calls.listLists()),
    refresh: () =>
      void load(listId ? calls.getList(listId) : calls.listLists()),
    openLink: (url) => void app?.openLink({ url }).catch(() => {}),
  };

  // The context of the connect, with the changes after it.
  const insets = (host ?? app?.getHostContext())?.safeAreaInsets;
  return (
    <main
      aria-busy={busy}
      style={{
        paddingTop: insets?.top,
        paddingRight: insets?.right,
        paddingBottom: insets?.bottom,
        paddingLeft: insets?.left,
      }}
    >
      {error && (
        <div className="alert" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="ghost"
            onClick={() => setError(null)}
          >
            {t.dismiss}
          </button>
        </div>
      )}
      {connectError ? (
        <p className="quiet">{t.loadFailed}</p>
      ) : !data ? (
        <p className="quiet">{t.loading}</p>
      ) : data.mode === "list" ? (
        <ListView list={data.list} busy={busy} actions={actions} />
      ) : (
        <IndexView lists={data.lists} busy={busy} actions={actions} />
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <View />
  </StrictMode>,
);
