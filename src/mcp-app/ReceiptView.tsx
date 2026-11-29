// The undo card after a delete through Claude (#207): what went, and one
// Undo button. The app has an Undo toast for each delete; this is the same
// for a delete that Claude made.
import { useState } from "react";
import { copy } from "@/copy";
import { calls, type Receipt, type ViewActions } from "./logic";

const t = copy.mcpApp;
const r = t.receipt;

/** The most names on the card. The others are a count. */
const MAX_NAMES = 5;

type State = "idle" | "busy" | "restored" | "already";

export function ReceiptView({
  receipt,
  actions,
}: {
  receipt: Receipt;
  actions: ViewActions;
}) {
  const [state, setState] = useState<State>("idle");
  const names =
    receipt.kind === "items" ? receipt.items.map((i) => i.name) : [];
  const canUndo = receipt.kind === "list" || names.length > 0;

  const undo = async () => {
    setState("busy");
    if (receipt.kind === "items") {
      const out = (await actions.call(
        calls.restoreItems(
          receipt.listId,
          receipt.items.map((i) => i.item_id),
        ),
      )) as { items?: { result: string }[] } | null;
      if (!out) return setState("idle");
      const back = out.items?.some((i) => i.result === "restored");
      setState(back ? "restored" : "already");
      if (back) actions.tell(t.context.restoredItems(names, receipt.listName));
    } else {
      const out = (await actions.call(calls.restoreList(receipt.listId))) as {
        result?: string;
      } | null;
      if (!out) return setState("idle");
      const back = out.result === "restored";
      setState(back ? "restored" : "already");
      if (back) actions.tell(t.context.restoredList(receipt.listName));
    }
  };

  return (
    <section className="receipt">
      <p>
        {receipt.kind === "items"
          ? r.deletedItems(names.length, receipt.listName)
          : r.deletedList(receipt.listName, receipt.itemCount)}
      </p>
      {names.length > 0 && (
        <p className="quiet">
          {r.names(names.slice(0, MAX_NAMES), names.length)}
        </p>
      )}
      {state === "restored" || state === "already" ? (
        <p role="status" className="quiet">
          {state === "restored" ? r.restored : r.alreadyBack}
        </p>
      ) : (
        canUndo && (
          <button
            type="button"
            className="secondary"
            disabled={state === "busy"}
            onClick={undo}
          >
            {r.undo}
          </button>
        )
      )}
    </section>
  );
}
