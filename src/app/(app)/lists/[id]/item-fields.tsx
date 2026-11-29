"use client";

import type { RefObject } from "react";
import { NOTES_MAX } from "@/shared/ops";
import { Stepper } from "../../_components/stepper";
import { UrlField, type UrlFieldHandle } from "../../_components/url-field";
import { SectionSelect } from "./section-select";

/**
 * The fields of an item after its name: the quantity and the store section
 * on one row, the URL (#140), and the notes. The add bar and the item sheet
 * use them. `compact` (the add bar) gives a smaller notes field: the bar
 * must stay short, or it covers the list.
 */
export function ItemFields({
  labels,
  compact = false,
  quantity,
  onQuantity,
  section,
  onSection,
  url,
  onUrl,
  urlRef,
  notes,
  onNotes,
}: {
  labels: {
    quantity: string;
    url: string;
    urlPlaceholder: string;
    notes: string;
    notesPlaceholder?: string;
  };
  compact?: boolean;
  quantity: number;
  onQuantity: (value: number) => void;
  section: string;
  onSection: (value: string) => void;
  url: string;
  onUrl: (value: string) => void;
  urlRef: RefObject<UrlFieldHandle | null>;
  notes: string;
  onNotes: (value: string) => void;
}) {
  return (
    <>
      <div className="flex items-end gap-3">
        <Stepper
          value={quantity}
          onChange={onQuantity}
          label={labels.quantity}
        />
        <div className="min-w-0 flex-1">
          <SectionSelect value={section} onChange={onSection} />
        </div>
      </div>
      <UrlField
        label={labels.url}
        placeholder={labels.urlPlaceholder}
        value={url}
        onChange={onUrl}
        handleRef={urlRef}
      />
      <wa-textarea
        suppressHydrationWarning
        label={labels.notes}
        value={notes}
        onInput={(e) => onNotes((e.target as HTMLTextAreaElement).value)}
        placeholder={labels.notesPlaceholder}
        maxlength={NOTES_MAX}
        rows={compact ? 2 : 3}
        resize={compact ? undefined : "auto"}
      ></wa-textarea>
    </>
  );
}
