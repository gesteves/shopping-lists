// One list in the view (#204): add, check, quantity, and edit. A change
// shows at once (an override on the item), and the next load of the list
// removes the override: the server data wins. Inline, a long list shows its
// first items and a button for full screen (#204).
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { copy } from "@/copy";
import { ITEM_NAME_MAX, NOTES_MAX } from "@/shared/ops";
import {
  calls,
  editFields,
  groupItems,
  INLINE_ITEMS,
  limitGroups,
  splitChecked,
  stepQuantity,
  urlHost,
  type ViewActions,
  type ViewItem,
  type ViewList,
} from "./logic";

const t = copy.mcpApp;
const ctx = t.context;

/** The quiet time after the last tap of a stepper, before the save. */
const QUANTITY_DELAY_MS = 600;

export function ListView({
  list,
  actions,
  superseded = false,
}: {
  list: ViewList;
  actions: ViewActions;
  /** A newer view shows this list (#206): this one takes no input. */
  superseded?: boolean;
}) {
  const [overrides, setOverrides] = useState<Map<string, Partial<ViewItem>>>(
    new Map(),
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  // All the items inline: the host gave no full screen.
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // New data from the server: drop the overrides, but not the quantity of
  // a stepper that waits to save.
  useEffect(
    () =>
      setOverrides((prev) => {
        const keep = new Map<string, Partial<ViewItem>>();
        for (const id of timers.current.keys()) {
          const quantity = prev.get(id)?.quantity;
          if (quantity !== undefined) keep.set(id, { quantity });
        }
        return keep;
      }),
    [list],
  );
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const override = (id: string, fields: Partial<ViewItem>) =>
    setOverrides((prev) =>
      new Map(prev).set(id, { ...prev.get(id), ...fields }),
    );

  const items = list.items.map((i) => ({ ...i, ...overrides.get(i.item_id) }));
  const { open, done } = splitChecked(items);
  const all = groupItems(open);
  const { groups, hidden } =
    actions.fullscreen || expanded
      ? { groups: all, hidden: 0 }
      : limitGroups(all, INLINE_ITEMS);

  const showAll = async () => {
    if (!(await actions.expand())) setExpanded(true);
  };

  const toggle = (item: ViewItem) => {
    const checked = !item.checked;
    override(item.item_id, { checked });
    void actions.write(
      calls.setChecked(list.list_id, item.item_id, checked),
      (checked ? ctx.checked : ctx.unchecked)(item.name, list.name),
    );
  };

  const step = (item: ViewItem, delta: number) => {
    const quantity = stepQuantity(item.quantity, delta);
    if (quantity === item.quantity) return;
    override(item.item_id, { quantity });
    const pending = timers.current;
    clearTimeout(pending.get(item.item_id));
    pending.set(
      item.item_id,
      setTimeout(() => {
        pending.delete(item.item_id);
        void actions.write(
          calls.update(list.list_id, item.item_id, { quantity }),
          ctx.quantity(item.name, list.name, quantity),
        );
      }, QUANTITY_DELAY_MS),
    );
  };

  const add = async () => {
    const name = draft.trim();
    if (!name) return;
    setDraft("");
    const ok = await actions.write(
      calls.add(list.list_id, name),
      ctx.added(name, list.name),
    );
    if (!ok) setDraft(name);
  };

  const row = (item: ViewItem) =>
    editing === item.item_id ? (
      <EditRow
        key={item.item_id}
        item={item}
        onCancel={() => setEditing(null)}
        onSave={async (fields) => {
          setEditing(null);
          override(item.item_id, fields);
          await actions.write(
            calls.update(list.list_id, item.item_id, fields),
            ctx.edited(item.name, list.name),
          );
        }}
      />
    ) : (
      <ItemRow
        key={item.item_id}
        item={item}
        onToggle={() => toggle(item)}
        onStep={(delta) => step(item, delta)}
        onEdit={() => setEditing(item.item_id)}
        onLink={() => actions.openLink(item.url)}
      />
    );

  return (
    <section
      aria-labelledby="list-name"
      className={superseded ? "superseded" : undefined}
    >
      {superseded && <p className="quiet note">{t.superseded}</p>}
      {/* inert: no input, and out of the accessibility tree. The note
          stays out of it, thus a screen reader still reads it. */}
      <div className="content" inert={superseded}>
        {actions.back && actions.fullscreen && (
          <button type="button" className="ghost back" onClick={actions.back}>
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M6.5 2 3.5 5l3 3" />
            </svg>
            {t.backToLists}
          </button>
        )}
        <h1 id="list-name">
          {list.name}
          {list.private && <span className="badge">{t.private}</span>}
        </h1>

        {items.length === 0 ? (
          <p className="quiet">{t.empty}</p>
        ) : open.length === 0 ? (
          <p className="quiet">{t.allChecked}</p>
        ) : (
          groups.map((group) => (
            <div className="group" key={group.label ?? ""}>
              {group.label !== null || all.length > 1 ? (
                <h2>{group.label ?? copy.sections.other}</h2>
              ) : null}
              <ul>{group.items.map(row)}</ul>
            </div>
          ))
        )}

        {hidden > 0 && (
          <button type="button" className="secondary wide" onClick={showAll}>
            {t.showAll(open.length)}
          </button>
        )}

        {done.length > 0 && (
          <div className="group done">
            <button
              type="button"
              className="fold"
              aria-expanded={showDone}
              onClick={() => setShowDone((v) => !v)}
            >
              <svg viewBox="0 0 10 10" aria-hidden="true">
                <path d="M3.5 2 6.5 5l-3 3" />
              </svg>
              {t.checked(done.length)}
            </button>
            {showDone && <ul>{done.map(row)}</ul>}
          </div>
        )}

        {/* The action at the bottom of the card (design guidelines). No
          <form> submit: the frame of a host can block forms (no
          allow-forms in its sandbox). Enter and the button do it. */}
        <div className="add">
          <input
            aria-label={t.addLabel}
            placeholder={t.addPlaceholder}
            value={draft}
            maxLength={ITEM_NAME_MAX}
            enterKeyHint="done"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onEnter(add)}
          />
          <button
            type="button"
            className="primary"
            disabled={!draft.trim()}
            onClick={add}
          >
            {t.add}
          </button>
        </div>
      </div>
    </section>
  );
}

/** A key handler that runs `action` on Enter (not while an IME composes). */
function onEnter(action: () => void) {
  return (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    action();
  };
}

function ItemRow({
  item,
  onToggle,
  onStep,
  onEdit,
  onLink,
}: {
  item: ViewItem;
  onToggle: () => void;
  onStep: (delta: number) => void;
  onEdit: () => void;
  onLink: () => void;
}) {
  const host = item.url ? urlHost(item.url) : "";
  return (
    <li className={item.checked ? "item checked" : "item"}>
      {/* The label makes a 44 px target round the small check. */}
      <label className="hit">
        <input
          type="checkbox"
          className="check"
          checked={item.checked}
          onChange={onToggle}
          aria-label={(item.checked ? t.uncheck : t.check)(item.name)}
        />
      </label>
      {/* Only the name is in the edit button: its label must have the
          text that it shows (WCAG 2.5.3). */}
      <div className="body">
        <span className="name">
          {/* Its target covers the name and the notes (.body). */}
          <button type="button" onClick={onEdit} aria-label={t.edit(item.name)}>
            {item.name}
          </button>
          {item.out_of_stock && (
            <span className="badge warn">{t.outOfStock}</span>
          )}
        </span>
        {item.notes && <span className="notes">{item.notes}</span>}
      </div>
      {host && (
        <button type="button" className="link" onClick={onLink}>
          {/* The name of the button has the host that it shows. */}
          <span className="sr-only">{t.linkFor(item.name)}</span>
          {host}
        </button>
      )}
      {!item.checked && (
        <span
          className="stepper"
          role="group"
          aria-label={t.quantity(item.name)}
        >
          <button
            type="button"
            onClick={() => onStep(-1)}
            disabled={item.quantity <= 1}
            aria-label={t.fewer(item.name)}
          >
            {"−"}
          </button>
          <output aria-live="polite">{item.quantity}</output>
          <button
            type="button"
            onClick={() => onStep(1)}
            aria-label={t.more(item.name)}
          >
            {"+"}
          </button>
        </span>
      )}
    </li>
  );
}

function EditRow({
  item,
  onCancel,
  onSave,
}: {
  item: ViewItem;
  onCancel: () => void;
  onSave: (fields: NonNullable<ReturnType<typeof editFields>>) => void;
}) {
  const [name, setName] = useState(item.name);
  const [notes, setNotes] = useState(item.notes);
  const [outOfStock, setOutOfStock] = useState(item.out_of_stock);
  const submit = () => {
    const fields = editFields(item, {
      name,
      notes,
      out_of_stock: outOfStock,
    });
    if (fields) onSave(fields);
    else onCancel();
  };
  return (
    <li className="item editing">
      {/* No <form> submit, as in the add field. */}
      <div
        className="form"
        role="group"
        aria-label={t.edit(item.name)}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      >
        <label>
          <span>{t.name}</span>
          <input
            value={name}
            maxLength={ITEM_NAME_MAX}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={onEnter(submit)}
          />
        </label>
        <label>
          <span>{t.notes}</span>
          <textarea
            value={notes}
            maxLength={NOTES_MAX}
            rows={2}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={outOfStock}
            onChange={(e) => setOutOfStock(e.target.checked)}
          />
          <span>{t.outOfStock}</span>
        </label>
        <div className="actions">
          <button type="button" className="ghost" onClick={onCancel}>
            {t.cancel}
          </button>
          <button type="button" className="primary" onClick={submit}>
            {t.save}
          </button>
        </div>
      </div>
    </li>
  );
}
