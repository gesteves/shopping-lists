// The store sections on the server: the live sections from the `sections`
// table, their version, and the section of each name (name_sections). The
// people edit the sections in the app and through MCP (applyOps).
import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Reader, Tx } from "@/db/client";
import { nameSections, storeSections } from "@/db/schema";
import { copy } from "@/copy";
import { prompts } from "@/prompts";
import { SECTION_NONE } from "@/shared/ops";
import { nameKeyOf } from "@/shared/section-key";
import {
  sortSections,
  type Section,
  type SectionRecord,
} from "@/shared/sections";

/** The live sections at one time. Load it again after a change. */
export interface Catalog {
  /** The live sections, by label. */
  readonly sections: readonly Section[];
  /** The keys of the live sections. */
  readonly keys: readonly string[];
  /** The version of the classifier answers (sectionsVersion). */
  readonly version: string;
  /** True if the value is the key of a live section, or "none". */
  isValid(value: string | null | undefined): boolean;
  /** The label of a valid value ("none" too), or null. */
  label(value: string | null | undefined): string | null;
}

/**
 * A hash of the keys, the labels, the hints, and the fixed text of the
 * classifier prompt. A change of one of them sorts the auto sections again.
 * The label is in it: Claude reads it, and a rename can change what a
 * section has. The model setting is not in it: a change of model does not
 * sort all the items again.
 */
export function sectionsVersion(
  sections: readonly Section[],
  template: string,
): string {
  const rows = [...sections]
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((s) => [s.key, s.label, s.hints]);
  return createHash("sha256")
    .update(JSON.stringify([rows, template]))
    .digest("base64url")
    .slice(0, 12);
}

/** A catalog of these sections. */
export function makeCatalog(list: readonly Section[]): Catalog {
  const sections = sortSections(list);
  const labels = new Map<string, string>([
    ...sections.map((s) => [s.key, s.label] as const),
    [SECTION_NONE, copy.sections.none],
  ]);
  return {
    sections,
    keys: sections.map((s) => s.key),
    version: sectionsVersion(sections, prompts.sectionClassifier.template),
    isValid: (value) => value != null && labels.has(value),
    label: (value) => (value == null ? null : (labels.get(value) ?? null)),
  };
}

/** All section rows, deleted rows too, by key. */
export function readSectionRows(db: Reader) {
  return db.select().from(storeSections).orderBy(asc(storeSections.key)).all();
}

/** The live sections now. It reads the table: about 30 small rows. */
export function loadCatalog(db: Reader): Catalog {
  return makeCatalog(
    db
      .select({
        key: storeSections.key,
        label: storeSections.label,
        hints: storeSections.hints,
      })
      .from(storeSections)
      .where(isNull(storeSections.deletedAt))
      .all(),
  );
}

/** The sections for the pull: all rows, deleted rows too. */
export function readSectionRecords(db: Reader): SectionRecord[] {
  return readSectionRows(db).map((row) => ({
    key: row.key,
    label: row.label,
    hints: row.hints,
    updatedAt: row.updatedAt.getTime(),
    deletedAt: row.deletedAt ? row.deletedAt.getTime() : null,
  }));
}

/** The tag of the sections of the pull. A change of a row changes it. */
export function sectionsTag(records: readonly SectionRecord[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        records.map((r) => [r.key, r.label, r.hints, r.deletedAt !== null]),
      ),
    )
    .digest("base64url")
    .slice(0, 16);
}

function memoRow(tx: Reader, key: string) {
  return tx
    .select()
    .from(nameSections)
    .where(eq(nameSections.nameKey, key))
    .get();
}

/**
 * The section of a person for a name (a name key), or null. It is for the
 * name with any notes. A key of a deleted section counts as no section.
 */
export function pickedSection(
  tx: Reader,
  catalog: Catalog,
  nameKey: string,
): string | null {
  const row = memoRow(tx, nameKey);
  return row && !row.auto && catalog.isValid(row.section) ? row.section : null;
}

/**
 * The section of an item from name_sections, or null. `key` is its
 * sectionKey() (src/shared/section-key.ts): the name and the notes. A
 * section of a person for the name comes first. A row of the classifier
 * counts only for the version of the catalog.
 */
export function lookupSection(
  tx: Reader,
  catalog: Catalog,
  key: string,
): string | null {
  const picked = pickedSection(tx, catalog, nameKeyOf(key));
  if (picked) return picked;
  const row = memoRow(tx, key);
  if (!row?.auto || !catalog.isValid(row.section)) return null;
  return row.version === catalog.version ? row.section : null;
}

/** Keep the section that a person selected for a name. */
export function savePickedSection(
  tx: Tx,
  catalog: Catalog,
  key: string,
  section: string,
  now: Date,
) {
  const values = {
    section,
    auto: false,
    version: catalog.version,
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

/** Remove each name_sections row of a section: the section was deleted. */
export function forgetSection(tx: Tx, section: string) {
  tx.delete(nameSections).where(eq(nameSections.section, section)).run();
}
