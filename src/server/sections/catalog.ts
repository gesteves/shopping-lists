// The store sections on the server: the valid keys, the version of the
// file, and the section of each name (name_sections). See
// src/copy/sections.ts.
import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { nameSections } from "@/db/schema";
import { copy } from "@/copy";
import { SECTIONS, type Section } from "@/copy/sections";
import { prompts } from "@/prompts";
import { SECTION_NONE } from "@/shared/ops";
import { nameKeyOf } from "@/shared/section-key";

/** The section keys of the file, in store order. */
export const SECTION_KEYS: readonly string[] = SECTIONS.map((s) => s.key);

/** The keys of the file and "none". */
export const VALID_SECTIONS: readonly string[] = [
  ...SECTION_KEYS,
  SECTION_NONE,
];

const VALID = new Set(VALID_SECTIONS);

const LABELS = new Map<string, string>([
  ...SECTIONS.map((s) => [s.key, s.label] as const),
  [SECTION_NONE, copy.sections.none],
]);

/** The label of a valid section ("none" too), or null. */
export function sectionLabel(value: string | null | undefined): string | null {
  return value == null ? null : (LABELS.get(value) ?? null);
}

/** True if the value is a key of the file, or "none". */
export function isValidSection(value: string | null | undefined): boolean {
  return value != null && VALID.has(value);
}

/**
 * A hash of the keys, the hints, and the fixed text of the classifier
 * prompt. A change of one of them sorts the auto sections again. A change
 * of a label does not: it is only the text of the app. The model setting
 * is not in it: a change of model does not sort all the items again.
 */
export function sectionsVersion(
  sections: readonly Section[],
  template: string,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([sections.map((s) => [s.key, s.hints ?? []]), template]),
    )
    .digest("base64url")
    .slice(0, 12);
}

export const SECTIONS_VERSION = sectionsVersion(
  SECTIONS,
  prompts.sectionClassifier.template,
);

function memoRow(tx: Tx, key: string) {
  return tx
    .select()
    .from(nameSections)
    .where(eq(nameSections.nameKey, key))
    .get();
}

/**
 * The section of a person for a name (a name key), or null. It is for the
 * name with any notes.
 */
export function pickedSection(tx: Tx, nameKey: string): string | null {
  const row = memoRow(tx, nameKey);
  return row && !row.auto && isValidSection(row.section) ? row.section : null;
}

/**
 * The section of an item from name_sections, or null. `key` is its
 * sectionKey() (src/shared/section-key.ts): the name and the notes. A
 * section of a person for the name comes first. A row of the classifier
 * counts only for this version.
 */
export function lookupSection(tx: Tx, key: string): string | null {
  const picked = pickedSection(tx, nameKeyOf(key));
  if (picked) return picked;
  const row = memoRow(tx, key);
  if (!row?.auto || !isValidSection(row.section)) return null;
  return row.version === SECTIONS_VERSION ? row.section : null;
}

/** Keep the section that a person selected for a name. */
export function savePickedSection(
  tx: Tx,
  key: string,
  section: string,
  now: Date,
) {
  const values = {
    section,
    auto: false,
    version: SECTIONS_VERSION,
    updatedAt: now,
  };
  tx.insert(nameSections)
    .values({ nameKey: key, ...values })
    .onConflictDoUpdate({ target: nameSections.nameKey, set: values })
    .run();
}

/**
 * Remove the section that a person selected for a name: the person set the
 * item back to Auto. A row of the classifier stays.
 */
export function forgetPickedSection(tx: Tx, key: string) {
  tx.delete(nameSections)
    .where(and(eq(nameSections.nameKey, key), eq(nameSections.auto, false)))
    .run();
}
