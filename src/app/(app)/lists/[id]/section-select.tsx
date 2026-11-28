"use client";

import { copy } from "@/copy";
import { SECTION_NONE } from "@/shared/ops";
import { useWaEvents } from "../../_components/wa";

/** The value of the "Auto" option: the classifier selects the section. */
export const AUTO = "auto";

/** The op value of a select value: null for Auto. */
export function sectionArg(value: string): string | null {
  return value === AUTO ? null : value;
}

/**
 * The store section of an item: Auto, each section of src/copy/sections.ts
 * by label, and "No section".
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
  const ref = useWaEvents<HTMLElement>({
    change: (event) =>
      onChange((event.currentTarget as HTMLSelectElement).value),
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
      {copy.sections.all.map((section) => (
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
    </wa-select>
  );
}
