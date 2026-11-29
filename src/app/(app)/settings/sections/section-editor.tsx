"use client";

import { useCallback, useRef, useState, type FormEvent } from "react";
import { useSectionCounts, useSections } from "@/client/hooks";
import type { SectionIndex } from "@/client/sections";
import { showToast } from "@/client/toasts";
import { useMedia } from "@/client/use-media";
import { write } from "@/client/write";
import { copy } from "@/copy";
import { isBlankName } from "@/shared/names";
import {
  SECTION_HINT_MAX,
  SECTION_HINTS_MAX,
  SECTION_LABEL_MAX,
  cleanHints,
  labelKey,
  newSectionKey,
  type SectionRecord,
} from "@/shared/sections";
import { useWaEvents } from "../../_components/wa";

/** The section in the sheet: a section to edit, or "new" for an add. */
type Editing = SectionRecord | "new";

/**
 * The store sections, by label, each with its hints and its item count. A
 * tap on a row opens the sheet to edit it; "Add section" opens it empty.
 */
export function SectionEditor() {
  const sections = useSections();
  const counts = useSectionCounts();
  const [editing, setEditing] = useState<Editing | null>(null);

  return (
    <>
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold tracking-tight">
          {copy.sections.title}
        </h1>
        <p className="text-ink-muted">{copy.sections.intro}</p>
        <wa-button
          suppressHydrationWarning
          variant="brand"
          className="self-start"
          onClick={() => setEditing("new")}
        >
          <wa-icon suppressHydrationWarning slot="start" name="plus"></wa-icon>
          {copy.sections.add}
        </wa-button>
      </header>
      {sections === undefined ? null : sections.sorted.length === 0 ? (
        <wa-callout suppressHydrationWarning variant="neutral">
          {copy.sections.empty}
        </wa-callout>
      ) : (
        <ul aria-label={copy.sections.title} className="flex flex-col gap-2">
          {sections.sorted.map((section) => {
            const count = counts?.get(section.key) ?? 0;
            return (
              <li key={section.key}>
                <button
                  type="button"
                  onClick={() => setEditing(section)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium break-words">
                      {section.label}
                    </span>
                    {section.hints.length > 0 && (
                      <span className="block truncate text-sm text-ink-muted">
                        {section.hints.join(", ")}
                      </span>
                    )}
                  </span>
                  {count > 0 && (
                    <>
                      <wa-badge
                        suppressHydrationWarning
                        pill
                        variant="neutral"
                        appearance="filled"
                        aria-hidden="true"
                      >
                        {count}
                      </wa-badge>
                      <span className="sr-only">
                        {copy.sections.items(count)}
                      </span>
                    </>
                  )}
                  <wa-icon
                    suppressHydrationWarning
                    name="chevron-right"
                    className="text-ink-muted"
                  ></wa-icon>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <SectionSheet
        editing={editing}
        sections={sections}
        counts={counts}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

/**
 * The sheet of one section, as the item sheet: a bottom drawer on a phone,
 * a dialog on a large screen. It does not focus the name when it opens, so
 * a phone does not open the keyboard for an edit of the hints only.
 */
function SectionSheet({
  editing,
  sections,
  counts,
  onClose,
}: {
  editing: Editing | null;
  sections: SectionIndex | undefined;
  counts: Map<string, number> | undefined;
  onClose: () => void;
}) {
  const large = useMedia("(min-width: 64rem)");
  // Keep the last section while the sheet closes, so its content stays.
  const [shown, setShown] = useState(editing);
  if (editing && editing !== shown) setShown(editing);
  // Each open gets a new form, with the values of that time.
  const [opens, setOpens] = useState(editing ? 1 : 0);
  const [open, setOpen] = useState(editing !== null);
  if ((editing !== null) !== open) {
    setOpen(editing !== null);
    if (editing) setOpens(opens + 1);
  }

  const ref = useWaEvents<HTMLElement>({
    "wa-after-hide": (event) => {
      // Only the sheet: the fields in it fire their own hide events.
      if (event.target === event.currentTarget) onClose();
    },
  });

  const label =
    shown && shown !== "new"
      ? copy.sections.editTitle(shown.label)
      : copy.sections.addTitle;
  const content = shown && sections && (
    <SectionForm
      key={`${shown === "new" ? "new" : shown.key}:${opens}`}
      section={shown === "new" ? null : shown}
      sections={sections}
      count={shown === "new" ? 0 : (counts?.get(shown.key) ?? 0)}
      onDone={onClose}
    />
  );
  return large ? (
    <wa-dialog
      suppressHydrationWarning
      ref={ref}
      open={editing !== null}
      label={label}
      light-dismiss
    >
      {content}
    </wa-dialog>
  ) : (
    <wa-drawer
      suppressHydrationWarning
      ref={ref}
      open={editing !== null}
      label={label}
      placement="bottom"
      light-dismiss
      style={{ "--size": "auto" }}
    >
      {content}
    </wa-drawer>
  );
}

interface TagInput extends HTMLElement {
  value: string[];
  inputValue: string;
}

interface Field extends HTMLElement {
  setCustomValidity(message: string): void;
  reportValidity(): boolean;
}

function SectionForm({
  section,
  sections,
  count,
  onDone,
}: {
  /** Null for a new section. */
  section: SectionRecord | null;
  sections: SectionIndex;
  /** The live items in the section now, for the delete toast. */
  count: number;
  onDone: () => void;
}) {
  const [label, setLabel] = useState(section?.label ?? "");
  const [hints, setHints] = useState<string[]>(section?.hints ?? []);
  const nameField = useRef<Field | null>(null);
  const hintsField = useRef<TagInput | null>(null);
  const hintEvents = useWaEvents<TagInput>({
    change: (event) => setHints([...(event.currentTarget as TagInput).value]),
    // The tag input has no maxlength: refuse a hint that is too long.
    "wa-create": (event) => {
      const { inputValue } = (event as CustomEvent<{ inputValue: string }>)
        .detail;
      if (inputValue.trim().length > SECTION_HINT_MAX) event.preventDefault();
    },
  });
  // Enter or a comma adds a hint (owner's choice), thus a hint has no comma:
  // the first sections have none. A hint with a comma from MCP stays one
  // hint, because the value goes in as a property, not as comma text.
  const [initialHints] = useState(hints);
  const hintsRef = useCallback(
    (el: TagInput | null) => {
      if (el && hintsField.current !== el) el.value = [...initialHints];
      hintsField.current = el;
      return hintEvents(el);
    },
    [hintEvents, initialHints],
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    const name = label.trim();
    if (isBlankName(name)) return;
    const other = sections.sorted.find(
      (s) => s.key !== section?.key && labelKey(s.label) === labelKey(name),
    );
    if (other) {
      nameField.current?.setCustomValidity(
        copy.sections.nameTaken(other.label),
      );
      nameField.current?.reportValidity();
      return;
    }
    // Text that the person typed but did not add with Enter is a hint too.
    const typed = hintsField.current?.inputValue.trim() ?? "";
    const next = cleanHints(typed ? [...hints, typed] : hints)
      .map((hint) => hint.slice(0, SECTION_HINT_MAX))
      .slice(0, SECTION_HINTS_MAX);
    if (!section) {
      const key = newSectionKey(name, new Set(sections.byKey.keys()));
      const ok = await write({
        type: "addSection",
        args: { key, label: name, hints: next },
      });
      // On a failure, the sheet stays open, and a toast tells why (#184).
      if (!ok) return;
    } else {
      const fields: { label?: string; hints?: string[] } = {};
      if (name !== section.label) fields.label = name;
      if (next.join("\n") !== section.hints.join("\n")) fields.hints = next;
      if (Object.keys(fields).length > 0) {
        const ok = await write({
          type: "updateSection",
          args: { key: section.key, fields },
        });
        if (!ok) return;
      }
    }
    onDone();
  }

  async function remove() {
    if (!section) return;
    const { key } = section;
    if (!(await write({ type: "deleteSection", args: { key } }))) return;
    onDone();
    showToast({
      message: copy.sections.deleted(section.label, count),
      action: {
        label: copy.common.undo,
        run: async () => {
          await write({ type: "restoreSection", args: { key } });
        },
      },
    });
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-5 pb-[env(safe-area-inset-bottom)]"
    >
      <wa-input
        suppressHydrationWarning
        ref={nameField as never}
        label={copy.sections.name}
        placeholder={copy.sections.namePlaceholder}
        value={label}
        onInput={(e) => {
          nameField.current?.setCustomValidity("");
          setLabel((e.target as HTMLInputElement).value);
        }}
        required
        maxlength={SECTION_LABEL_MAX}
      ></wa-input>
      <wa-tag-input
        suppressHydrationWarning
        ref={hintsRef}
        label={copy.sections.hints}
        hint={copy.sections.hintsHint}
        placeholder={copy.sections.hintsPlaceholder}
        delimiter=","
        max-tags={SECTION_HINTS_MAX}
        enterkeyhint="enter"
      ></wa-tag-input>
      <div className="flex flex-wrap items-center gap-2">
        {section && (
          <wa-button
            suppressHydrationWarning
            variant="danger"
            appearance="plain"
            onClick={() => void remove()}
          >
            <wa-icon
              suppressHydrationWarning
              slot="start"
              name="trash-can"
            ></wa-icon>
            {copy.sections.delete}
          </wa-button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <wa-button
            suppressHydrationWarning
            appearance="plain"
            onClick={onDone}
          >
            {copy.common.cancel}
          </wa-button>
          <wa-button suppressHydrationWarning type="submit" variant="brand">
            {copy.common.save}
          </wa-button>
        </div>
      </div>
    </form>
  );
}
