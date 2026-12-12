// The list index in the view (#204). Inline, a tap on a list asks Claude to
// show it: an inline card has no drill-in (design guidelines). In full
// screen (for example from the entry point), the list opens in this view.
import { copy } from "@/copy";
import type { ViewActions, ViewListRow } from "./logic";

const t = copy.mcpApp;

export function IndexView({
  lists,
  actions,
  agent,
}: {
  lists: ViewListRow[];
  actions: ViewActions;
  /** The name of the host assistant (#230), or null. */
  agent: string | null;
}) {
  return (
    <section aria-labelledby="index-heading">
      <h1 id="index-heading">{t.heading}</h1>
      {lists.length === 0 ? (
        <p className="quiet">{t.noLists(agent)}</p>
      ) : (
        <ul className="lists">
          {lists.map((list) => (
            <li key={list.list_id}>
              <button
                type="button"
                className="list-row"
                onClick={() => actions.showList(list)}
              >
                <span className="name">
                  {list.name}
                  {list.private && <span className="badge">{t.private}</span>}
                </span>
                <span className="count">
                  {list.summary ?? t.remaining(list.unchecked)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
