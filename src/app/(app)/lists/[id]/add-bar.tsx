"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useSuggestionCandidates } from "@/client/hooks";
import { rankSuggestions } from "@/client/suggest";
import { copy } from "@/copy";
import type { OpRequest } from "@/client/sync";
import { showToast } from "@/client/toasts";
import { write as writeOps } from "@/client/write";
import { isBlankName, nameKey } from "@/shared/names";
import { pastePlan, pastedNames } from "@/shared/paste";
import { ITEM_NAME_MAX, NOTES_MAX, QUANTITY_MAX } from "@/shared/ops";
import type { ItemRecord } from "@/shared/sync";
import { normalizeUrl } from "@/shared/url";
import { checkedFields, type Entry } from "@/shared/duplicate";
import { Stepper } from "../../_components/stepper";
import { UrlField, type UrlFieldHandle } from "../../_components/url-field";
import { ConfirmDialog } from "../../_components/wa";
import { AUTO, SectionSelect, sectionArg } from "./section-select";

/**
 * The add bar at the bottom of a list. The name is required. The quantity,
 * the store section, the URL (#140), and the notes are behind the details
 * button, below the name. Typing shows suggestions from past items (#14).
 * A name that is already on the list asks first. A paste of many lines
 * adds one item for each line (#184).
 */
export function AddBar({
  listId,
  items,
}: {
  listId: string;
  /** The items of this list that are not deleted. */
  items: ItemRecord[];
}) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");
  const [url, setUrl] = useState("");
  const [section, setSection] = useState(AUTO);
  const urlField = useRef<UrlFieldHandle>(null);
  const [details, setDetails] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const [duplicate, setDuplicate] = useState<{
    item: ItemRecord;
    entry: Entry;
    /** The section of the form, or null for Auto. */
    section: string | null;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const ids = {
    name: useId(),
    notes: useId(),
    details: useId(),
    listbox: useId(),
  };

  const candidates = useSuggestionCandidates(listId);
  const suggestions = useMemo(() => {
    if (!candidates) return [];
    // The unchecked items of this list are there already.
    const exclude = new Set(
      items.filter((i) => !i.checked).map((i) => nameKey(i.name)),
    );
    return rankSuggestions(name, candidates, { exclude });
  }, [candidates, items, name]);
  const open = focused && !dismissed && suggestions.length > 0;

  function reset() {
    // Clear the form before the write: text typed for the next item while
    // the write runs must stay.
    setName("");
    setQuantity(1);
    setNotes("");
    setUrl("");
    setSection(AUTO);
    setDetails(false);
    setActive(-1);
    setDismissed(false);
  }

  async function add(entry: Entry) {
    const key = nameKey(entry.name);
    if (isBlankName(key)) return;
    // The field is invalid, thus a submit cannot get here with it open. A
    // suggestion can, and so can a submit with the details closed: show
    // the field and its error.
    const link = normalizeUrl(entry.url ?? "");
    if (link === undefined) {
      setDetails(true);
      requestAnimationFrame(() => urlField.current?.reportValidity());
      return;
    }
    entry = { ...entry, url: link };
    // The section of the form: Auto is no section in the op.
    const picked = sectionArg(section);
    const match = items.find((i) => nameKey(i.name) === key);
    if (match) {
      // Keep the form: Cancel must not lose the name, quantity, and notes.
      // It clears when the user confirms (#104).
      setDismissed(true);
      setDuplicate({ item: match, entry, section: picked });
      return;
    }
    reset();
    // Keep the keyboard open for the next item.
    input.current?.focus();
    await write(entry, [
      {
        type: "addItem",
        args: {
          itemId: crypto.randomUUID(),
          listId,
          name: entry.name.trim(),
          quantity: entry.quantity,
          notes: entry.notes.trim(),
          url: link,
          ...(picked !== null && { section: picked }),
        },
      },
    ]);
  }

  /**
   * Do the writes of an entry. The form is clear already, thus a failed
   * write shows a toast with the name. The other ops of the entry stop.
   */
  async function write(entry: Entry, requests: OpRequest[]) {
    await writeOps(requests, {
      area: "add",
      message: copy.addBar.failed(entry.name.trim()),
    });
  }

  /**
   * A paste of many lines: one item for each line, with the dedupe rules
   * of an add. One line is a normal paste. The text in the field stays.
   */
  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const names = pastedNames(event.clipboardData.getData("text/plain"));
    if (!names) return;
    event.preventDefault();
    setDismissed(true);
    void addPasted(names);
  }

  async function addPasted(names: string[]) {
    const plan = pastePlan(names, listId, items);
    const ok = await writeOps(plan.requests, {
      area: "add",
      message: copy.addBar.pasteFailed,
    });
    if (!ok) return;
    showToast({
      message: copy.addBar.pasted(
        plan.added.length,
        plan.unchecked.length,
        plan.onList.length,
      ),
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void add({ name, quantity, notes, url });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((a) => (a + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((a) => (a <= 0 ? suggestions.length - 1 : a - 1));
    } else if (event.key === "Escape") {
      event.preventDefault();
      setDismissed(true);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      void add({ name: suggestions[active].name, quantity, notes, url });
    }
  }

  async function resolveDuplicate() {
    if (!duplicate) return;
    const { item, entry, section: picked } = duplicate;
    setDuplicate(null);
    reset();
    // A section selected in the form goes on the item too.
    const sectionOps: OpRequest[] =
      picked !== null && (picked !== item.section || item.sectionAuto !== false)
        ? [
            {
              type: "updateItem",
              args: { itemId: item.id, fields: { section: picked } },
            },
          ]
        : [];
    if (item.checked) {
      const fields = checkedFields(item, entry);
      await write(entry, [
        { type: "uncheck", args: { itemId: item.id } },
        ...(fields
          ? [{ type: "updateItem" as const, args: { itemId: item.id, fields } }]
          : []),
        ...sectionOps,
      ]);
    } else {
      await write(entry, [
        {
          type: "updateItem",
          args: {
            itemId: item.id,
            fields: {
              quantity: Math.min(QUANTITY_MAX, item.quantity + entry.quantity),
            },
          },
        },
        ...sectionOps,
      ]);
    }
    input.current?.focus();
  }

  return (
    <form
      onSubmit={submit}
      aria-label={copy.addBar.label}
      // -mb-(--main-pb): no gap below the bar (layout.tsx).
      className="sticky bottom-0 -mx-4 mt-auto -mb-(--main-pb) border-t border-line bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:mx-0 lg:rounded-t-2xl lg:border-x"
    >
      {open && (
        <ul
          id={ids.listbox}
          role="listbox"
          aria-label={copy.addBar.suggestions}
          className="absolute inset-x-4 bottom-full mb-2 overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
        >
          {suggestions.map((s, i) => (
            <li
              key={s.key}
              id={`${ids.listbox}-${i}`}
              role="option"
              aria-selected={i === active}
              // Keep the focus in the field, so the keyboard stays open.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void add({ name: s.name, quantity, notes, url })}
              className={`flex min-h-12 cursor-pointer items-center px-4 py-2 text-lg leading-snug wrap-anywhere ${i === active ? "bg-accent-soft" : "hover:bg-accent-soft"}`}
            >
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <label htmlFor={ids.name} className="sr-only">
          {copy.addBar.name}
        </label>
        <input
          ref={input}
          id={ids.name}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setActive(-1);
            setDismissed(false);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={ids.listbox}
          aria-activedescendant={
            open && active >= 0 ? `${ids.listbox}-${active}` : undefined
          }
          placeholder={copy.addBar.placeholder}
          maxLength={ITEM_NAME_MAX}
          enterKeyHint="enter"
          autoComplete="off"
          // A native input (the suggestions need aria-activedescendant),
          // with the look of a large <wa-input>.
          className="h-(--wa-form-control-height) min-w-0 flex-1 rounded-(--wa-form-control-border-radius) border-(length:--wa-form-control-border-width) border-(--wa-form-control-border-color) bg-(--wa-form-control-background-color) px-(--wa-form-control-padding-inline) text-(length:--wa-font-size-l) text-(--wa-form-control-value-color) placeholder:text-(--wa-form-control-placeholder-color)"
        />
        <wa-button
          suppressHydrationWarning
          appearance="plain"
          size="l"
          aria-expanded={details}
          aria-controls={ids.details}
          onClick={() => setDetails(!details)}
        >
          <wa-icon
            suppressHydrationWarning
            name="sliders"
            label={copy.addBar.details}
          ></wa-icon>
        </wa-button>
        <wa-button
          suppressHydrationWarning
          type="submit"
          variant="brand"
          size="l"
          disabled={isBlankName(name)}
        >
          <wa-icon suppressHydrationWarning slot="start" name="plus"></wa-icon>
          {copy.addBar.add}
        </wa-button>
      </div>
      {details && (
        <div id={ids.details} className="mt-3 flex flex-col gap-3">
          {/* One row: the bar must stay short, or it covers the list. */}
          <div className="flex items-end gap-3">
            <Stepper
              value={quantity}
              onChange={setQuantity}
              label={copy.addBar.quantity}
            />
            <div className="min-w-0 flex-1">
              <SectionSelect value={section} onChange={setSection} />
            </div>
          </div>
          <UrlField
            label={copy.addBar.url}
            placeholder={copy.addBar.urlPlaceholder}
            value={url}
            onChange={setUrl}
            handleRef={urlField}
          />
          <wa-textarea
            suppressHydrationWarning
            label={copy.addBar.notes}
            value={notes}
            onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)}
            placeholder={copy.addBar.notesPlaceholder}
            maxlength={NOTES_MAX}
            rows={2}
          ></wa-textarea>
        </div>
      )}
      <ConfirmDialog
        open={duplicate !== null}
        label={
          duplicate?.item.checked
            ? copy.addBar.checkedTitle(duplicate.item.name)
            : copy.addBar.duplicateTitle(duplicate?.item.name ?? "")
        }
        confirmLabel={
          duplicate?.item.checked
            ? copy.addBar.checkedConfirm
            : copy.addBar.duplicateConfirm
        }
        onConfirm={resolveDuplicate}
        onClose={() => setDuplicate(null)}
      >
        {duplicate &&
          (duplicate.item.checked
            ? checkedBody(duplicate.item, duplicate.entry)
            : copy.addBar.duplicateBody(
                duplicate.entry.quantity,
                Math.min(
                  QUANTITY_MAX,
                  duplicate.item.quantity + duplicate.entry.quantity,
                ),
              ))}
      </ConfirmDialog>
    </form>
  );
}

/** The text of the prompt for a checked item. It tells the changes. */
function checkedBody(item: ItemRecord, entry: Entry) {
  const fields = checkedFields(item, entry);
  return fields
    ? copy.addBar.checkedBodyChanges(fields.quantity, {
        notes: fields.notes !== undefined,
        url: fields.url !== undefined,
      })
    : copy.addBar.checkedBody;
}
