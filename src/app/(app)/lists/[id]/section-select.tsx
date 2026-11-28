"use client";

import { useRouter } from "next/navigation";
import { useSections } from "@/client/hooks";
import { copy } from "@/copy";
import { SECTION_NONE } from "@/shared/ops";
import { useWaEvents } from "../../_components/wa";

/** The value of the "Auto" option: the classifier selects the section. */
export const AUTO = "auto";

/**
 * The value of the "Edit sections…" option. It is not a section key (keys
 * have no "_"), thus no section can have it.
 */
const EDIT = "_edit";

/** The page that edits the store sections. */
export const SECTIONS_PATH = "/settings/sections";

/** The op value of a select value: null for Auto. */
export function sectionArg(value: string): string | null {
  return value === AUTO ? null : value;
}

/**
 * The store section of an item: Auto, each live section by label, "No
 * section", and "Edit sections…", which opens the section editor.
 */
export function SectionSelect({
  value,
  onChange,
  autoLabel = copy.sections.auto,
}: {
  /** AUTO, a section key, or SECTION_NONE. */
  value: string;
  onChange: (value: string) => void;
  /** The text of the Auto option, for example with the current section. */
  autoLabel?: string;
}) {
  const sections = useSections();
  const router = useRouter();
  const ref = useWaEvents<HTMLElement>({
    change: (event) => {
      const select = event.currentTarget as HTMLSelectElement;
      if (select.value !== EDIT) {
        onChange(select.value);
        return;
      }
      // Not a value: put the last value back, then open the editor.
      select.value = value;
      router.push(SECTIONS_PATH);
    },
  });
  return (
    <wa-select
      suppressHydrationWarning
      ref={ref}
      label={copy.sections.label}
      value={value}
    >
      <wa-option suppressHydrationWarning value={AUTO}>
        {autoLabel}
      </wa-option>
      <wa-divider suppressHydrationWarning></wa-divider>
      {sections?.sorted.map((section) => (
        <wa-option
          suppressHydrationWarning
          key={section.key}
          value={section.key}
        >
          {section.label}
        </wa-option>
      ))}
      <wa-divider suppressHydrationWarning></wa-divider>
      <wa-option suppressHydrationWarning value={SECTION_NONE}>
        {copy.sections.none}
      </wa-option>
      <wa-divider suppressHydrationWarning></wa-divider>
      <wa-option suppressHydrationWarning value={EDIT}>
        {copy.sections.edit}
      </wa-option>
    </wa-select>
  );
}
