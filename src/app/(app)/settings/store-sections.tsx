"use client";

import Link from "next/link";
import { useSections } from "@/client/hooks";
import { copy } from "@/copy";
import { SECTIONS_PATH } from "../lists/[id]/section-select";

/** The "Store sections" part of Settings: the count, and the editor link. */
export function StoreSectionsSetting() {
  const sections = useSections();
  return (
    <section aria-labelledby="store-sections" className="flex flex-col gap-3">
      <h2 id="store-sections" className="text-xl font-semibold">
        {copy.sections.title}
      </h2>
      <p className="text-ink-muted">{copy.sections.settingsHint}</p>
      <Link
        href={SECTIONS_PATH}
        className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{copy.sections.manage}</span>
          {/* Keep the line while the count loads, so the row does not move. */}
          <span className="block text-sm text-ink-muted">
            {sections ? copy.sections.count(sections.sorted.length) : " "}
          </span>
        </span>
        <wa-icon
          suppressHydrationWarning
          name="chevron-right"
          className="text-ink-muted"
        ></wa-icon>
      </Link>
    </section>
  );
}
