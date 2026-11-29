// The list index in the view (#204). A tap on a list opens it in the view.
import { copy } from "@/copy";
import type { ViewActions, ViewListRow } from "./logic";

const t = copy.mcpApp;

export function IndexView({
  lists,
  busy,
  actions,
}: {
  lists: ViewListRow[];
  busy: boolean;
  actions: ViewActions;
}) {
  return (
    <section aria-labelledby="index-heading">
      <header className="bar">
        <h1 id="index-heading">{t.heading}</h1>
        <button
          type="button"
          className="ghost"
          onClick={actions.refresh}
          disabled={busy}
        >
          {t.refresh}
        </button>
      </header>
      {lists.length === 0 ? (
        <p className="quiet">{t.noLists}</p>
      ) : (
        <ul className="lists">
          {lists.map((list) => (
            <li key={list.list_id}>
              <button
                type="button"
                className="list-row"
                onClick={() => actions.open(list.list_id)}
              >
                <span className="name">
                  {list.name}
                  {list.private && <span className="badge">{t.private}</span>}
                </span>
                <span className="count">{t.remaining(list.unchecked)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
