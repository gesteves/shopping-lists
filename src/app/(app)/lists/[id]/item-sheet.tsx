"use client";

import { useRef, useState, type FormEvent } from "react";
import { itemHistory } from "@/client/format";
import { useSections, useUsers } from "@/client/hooks";
import {
  NO_SECTIONS,
  isValidSection,
  type SectionIndex,
} from "@/client/sections";
import { write } from "@/client/write";
import { copy } from "@/copy";
import { isBlankName } from "@/shared/names";
import { ITEM_NAME_MAX } from "@/shared/ops";
import type { ItemRecord } from "@/shared/sync";
import { normalizeUrl } from "@/shared/url";
import {
  ResponsiveSheet,
  useLatched,
} from "../../_components/responsive-sheet";
import type { UrlFieldHandle } from "../../_components/url-field";
import { ItemFields } from "./item-fields";
import { AUTO, sectionArg } from "./section-select";

/**
 * Edit an item: name, quantity, store section, URL (#140), and notes, with
 * who added and changed it.
 * Move and Delete are in the menu of the row (#131), not here.
 * A bottom drawer on a phone, a dialog on a large screen. Neither focuses
 * the name field when it opens, so a phone does not open the keyboard.
 */
export function ItemSheet({
  item,
  onClose,
}: {
  item: ItemRecord | null;
  onClose: () => void;
}) {
  // Each open gets a new form. Without this, a second open of the same item
  // kept the form of the first open, and a save compared the fields with
  // the old values (#140).
  const { shown, opens } = useLatched(item);
  return (
    <ResponsiveSheet
      open={item !== null}
      label={copy.itemSheet.title}
      onClose={onClose}
    >
      {shown && (
        <SheetForm key={`${shown.id}:${opens}`} item={shown} onDone={onClose} />
      )}
    </ResponsiveSheet>
  );
}

/** The select value of an item: its selected section, or Auto. */
function selectValue(item: ItemRecord, sections: SectionIndex): string {
  return item.sectionAuto === false && isValidSection(item.section, sections)
    ? item.section!
    : AUTO;
}

function SheetForm({ item, onDone }: { item: ItemRecord; onDone: () => void }) {
  const users = useUsers();
  const sections = useSections() ?? NO_SECTIONS;
  // The values when the sheet opened. A save sends only the fields that the
  // user changed, thus it keeps an edit of the other person in the meantime.
  const [initial] = useState(item);
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity);
  const [notes, setNotes] = useState(item.notes);
  // A row from an older server has no url.
  const [url, setUrl] = useState(item.url ?? "");
  // The sections load after the first render: then the picked section is
  // valid. Until the person changes it, follow the item.
  const [picked, setSection] = useState<string | null>(null);
  const section = picked ?? selectValue(item, sections);
  const urlField = useRef<UrlFieldHandle>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const link = normalizeUrl(url);
    if (link === undefined) {
      urlField.current?.reportValidity();
      return;
    }
    const fields: {
      name?: string;
      quantity?: number;
      notes?: string;
      url?: string;
      section?: string | null;
    } = {};
    if (!isBlankName(name) && name.trim() !== initial.name) {
      fields.name = name.trim();
    }
    if (quantity !== initial.quantity) fields.quantity = quantity;
    if (link !== (initial.url ?? "")) fields.url = link;
    if (notes.trim() !== initial.notes.trim()) fields.notes = notes.trim();
    if (picked !== null && picked !== selectValue(initial, sections)) {
      fields.section = sectionArg(picked);
    }
    if (Object.keys(fields).length > 0) {
      // On a failure, the sheet stays open with the changes, and a toast
      // tells why (#184).
      const ok = await write({
        type: "updateItem",
        args: { itemId: item.id, fields },
      });
      if (!ok) return;
    }
    onDone();
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-5 pb-[env(safe-area-inset-bottom)]"
    >
      <wa-input
        suppressHydrationWarning
        label={copy.itemSheet.name}
        value={name}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        required
        maxlength={ITEM_NAME_MAX}
      ></wa-input>
      <ItemFields
        labels={copy.itemSheet}
        quantity={quantity}
        onQuantity={setQuantity}
        section={section}
        onSection={setSection}
        url={url}
        onUrl={setUrl}
        urlRef={urlField}
        notes={notes}
        onNotes={setNotes}
      />
      <ul className="text-sm text-ink-muted">
        {users &&
          itemHistory(item, users).map((line) => <li key={line}>{line}</li>)}
      </ul>
      <div className="flex items-center justify-end gap-2">
        <wa-button suppressHydrationWarning appearance="plain" onClick={onDone}>
          {copy.common.cancel}
        </wa-button>
        <wa-button suppressHydrationWarning type="submit" variant="brand">
          {copy.common.save}
        </wa-button>
      </div>
    </form>
  );
}
