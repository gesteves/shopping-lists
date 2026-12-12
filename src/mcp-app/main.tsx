// The list view in Claude (MCP Apps, #204). The host shows this page in a
// frame when Claude calls get_list or list_lists. The view calls only the
// tools of the server (app.callServerTool), thus each write goes through
// applyOps. A write calls an app-only twin, with via "app" (#222): the
// person made it. See "MCP Apps" in docs/PLAN.md.
import type { App, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { copy } from "@/copy";
import { agentOfName } from "@/shared/agent";
import { IndexView } from "./IndexView";
import { ListView } from "./ListView";
import { ReceiptView } from "./ReceiptView";
import {
  calls,
  routeResult,
  viewData,
  type ToolCall,
  type ViewActions,
  type ViewData,
  type ViewListRow,
} from "./logic";
import { viewKey, watchSupersede } from "./supersede";
import "./styles.css";

const t = copy.mcpApp;

/**
 * The time between two checks for changes of the other person (#204).
 * The view checks only while the user can see it.
 */
const POLL_MS = 15_000;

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
  // A newer view shows the same list (#206).
  const [superseded, setSuperseded] = useState(false);
  // The host keeps only the last model context, thus send all the lines.
  const changes = useRef<string[]>([]);
  // The index rows, when a tap in full screen opened a list in this view.
  const [backTo, setBackTo] = useState<ViewListRow[] | null>(null);

  const { app, error: connectError } = useApp({
    appInfo: { name: "shopping-lists", version: "1.0.0" },
    capabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    onAppCreated: (created) => {
      // Show the result, or load the list that it names (#206).
      created.ontoolresult = (result) => {
        const route = routeResult(
          created.getHostContext()?.toolInfo?.tool.name,
          result.structuredContent,
        );
        if (route?.kind === "show") setData(route.data);
        else if (route?.kind === "load") {
          run(created, calls.getList(route.listId))
            .then((out) => {
              const next = viewData(out);
              if (next) setData(next);
            })
            .catch((e) =>
              setError(e instanceof CallError ? e.message : t.loadFailed),
            );
        }
      };
      // An update has only the fields that changed.
      created.onhostcontextchanged = (ctx) =>
        setHost((prev) => ({ ...created.getHostContext(), ...prev, ...ctx }));
      created.onteardown = async () => ({});
    },
  });
  useHostStyles(app, app?.getHostContext());
  // The context of the connect, with the changes after it.
  const context = host ?? app?.getHostContext();
  // The assistant that shows the view (#230), from the host name. Null for
  // a host that we do not know: the copy then names no assistant.
  const agent = agentOfName(app?.getHostVersion()?.name);
  const agentName = agent === null ? null : copy.agents[agent];

  const load = useCallback(
    async (call: ToolCall, quiet = false) => {
      if (!app) return;
      if (!quiet) setBusy(true);
      try {
        const next = viewData(await run(app, call));
        if (next) setData(next);
        if (!quiet) setError(null);
      } catch (e) {
        if (!quiet) setError(e instanceof CallError ? e.message : t.loadFailed);
      } finally {
        if (!quiet) setBusy(false);
      }
    },
    [app],
  );

  const listId = data?.mode === "list" ? data.list.list_id : null;
  const version = data?.mode === "list" ? data.list.version : undefined;

  // Step back when a newer view shows the same list (#206). The key comes
  // from the ID of the tool call, one time for each list of this view.
  const callId = app?.getHostContext()?.toolInfo?.id;
  useEffect(() => {
    if (!listId) return;
    return watchSupersede(listId, viewKey(callId), () => setSuperseded(true));
  }, [listId, callId]);

  // Changes of the other person (#204): while the user can see the view,
  // ask for the version of the list. A new version loads the list again.
  // A check that fails changes nothing: the next one tries again.
  useEffect(() => {
    if (!app || !listId || version === undefined || superseded) return;
    let stopped = false;
    const check = async () => {
      if (document.hidden) return;
      try {
        const out = (await run(app, calls.listVersion(listId))) as {
          version?: string;
        };
        if (!stopped && out?.version && out.version !== version) {
          await load(calls.getList(listId), true);
        }
      } catch {
        // The next check tries again.
      }
    };
    const timer = setInterval(check, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [app, listId, version, load, superseded]);

  // The host keeps only the last model context, thus send all the lines.
  const tell = (line: string) => {
    if (!app || superseded) return;
    changes.current.push(line);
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
  };

  const actions: ViewActions = {
    call: async (call) => {
      if (!app) return null;
      try {
        const out = await run(app, call);
        setError(null);
        return out;
      } catch (e) {
        setError(e instanceof CallError ? e.message : t.failed);
        return null;
      }
    },
    tell,
    write: async (call, line) => {
      if (!app || !listId || superseded) return false;
      try {
        await run(app, call);
      } catch (e) {
        setError(e instanceof CallError ? e.message : t.failed);
        await load(calls.getList(listId));
        return false;
      }
      tell(line);
      await load(calls.getList(listId));
      return true;
    },
    openLink: (url) => void app?.openLink({ url }).catch(() => {}),
    // Inline, navigation goes through the chat (design guidelines): Claude
    // calls get_list, and the list shows in a new view. Only after a tap.
    // In full screen, drill-in is allowed: the list opens in this view.
    showList: (row) => {
      if (!app) return;
      if (context?.displayMode === "fullscreen" && data?.mode === "index") {
        setBackTo(data.lists);
        setSuperseded(false);
        void load(calls.getList(row.list_id));
        return;
      }
      app
        .sendMessage({
          role: "user",
          content: [{ type: "text", text: t.showList(row.name) }],
        })
        .then((result) => {
          if (result.isError) setError(t.messageFailed(agentName));
        })
        // A timeout: Claude can still get the message. Say nothing.
        .catch(() => {});
    },
    // Show the old rows at once, then load them again: the summaries can
    // be new. A failed load keeps the old rows.
    back: backTo
      ? () => {
          setBackTo(null);
          setSuperseded(false);
          setError(null);
          setData({ mode: "index", lists: backTo });
          void load(calls.listLists(), true);
        }
      : undefined,
    expand: async () => {
      if (!app || !context?.availableDisplayModes?.includes("fullscreen")) {
        return false;
      }
      try {
        const { mode } = await app.requestDisplayMode({ mode: "fullscreen" });
        return mode === "fullscreen";
      } catch {
        return false;
      }
    },
    fullscreen: context?.displayMode === "fullscreen",
  };

  const insets = context?.safeAreaInsets;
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
        <Skeleton />
      ) : data.mode === "list" ? (
        <ListView list={data.list} actions={actions} superseded={superseded} />
      ) : data.mode === "receipt" ? (
        <ReceiptView receipt={data.receipt} actions={actions} />
      ) : (
        <IndexView lists={data.lists} actions={actions} agent={agentName} />
      )}
    </main>
  );
}

/** The shape of a list while the data comes (no spinner: guidelines). */
function Skeleton() {
  return (
    <section className="skeleton" aria-busy="true" aria-label={t.loading}>
      <div className="bone heading" />
      {[0.55, 0.4, 0.65].map((width) => (
        <div className="bone-row" key={width}>
          <div className="bone dot" />
          <div className="bone" style={{ width: `${width * 100}%` }} />
        </div>
      ))}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <View />
  </StrictMode>,
);
