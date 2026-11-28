// The store sections: the shape, the limits, and the keys. The people edit
// the sections in the app (/settings/sections) and through MCP. The server
// keeps them in the `sections` table, and each pull sends them when they
// changed. This file imports only other shared files.
import { nameKey } from "./names";

export const SECTION_LABEL_MAX = 60;
export const SECTION_HINT_MAX = 80;
export const SECTION_HINTS_MAX = 40;
/** The longest key (the `section` field of an item). */
export const SECTION_KEY_MAX = 40;

/** A section as the classifier and the UI use it. */
export interface Section {
  /** Stable, kebab-case, on each item. "none" and "auto" are not keys. */
  key: string;
  /** The text that the app shows. */
  label: string;
  /** What the section has. Only the classifier (Claude) reads them. */
  hints: readonly string[];
}

/** A section in the pull, deleted sections included. */
export interface SectionRecord extends Section {
  hints: string[];
  updatedAt: number;
  /** Not null for a deleted section. An add of its key brings it back. */
  deletedAt: number | null;
}

/** Keys that an item uses for other things. */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(["none", "auto"]);

/** The sections by label, as the dropdown and the groups show them. */
export function sortSections<T extends Section>(sections: Iterable<T>): T[] {
  return [...sections].sort(
    (a, b) => a.label.localeCompare(b.label, "en") || (a.key < b.key ? -1 : 1),
  );
}

/** The value that two labels share if they are the same label. */
export function labelKey(label: string): string {
  return nameKey(label);
}

/** The hints with no empty or repeated hint (case-insensitive). */
export function cleanHints(hints: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hint of hints) {
    const text = hint.trim();
    const key = nameKey(text);
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** The kebab-case form of a label, or "" if it has no letters or digits. */
export function slugify(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SECTION_KEY_MAX - 5)
    .replace(/-+$/g, "");
}

/**
 * A new key for a label: its slug, or the slug and 4 random characters if
 * `taken` has the slug (or it is reserved or empty). `taken` is the keys of
 * the live sections. The key of a deleted section is free: an add of it
 * brings that section back.
 */
export function newSectionKey(
  label: string,
  taken: ReadonlySet<string>,
  random: () => number = Math.random,
): string {
  const slug = slugify(label) || "section";
  if (!taken.has(slug) && !RESERVED_KEYS.has(slug)) return slug;
  for (;;) {
    const suffix = Array.from(
      { length: 4 },
      () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random() * 36)],
    ).join("");
    const key = `${slug}-${suffix}`;
    if (!taken.has(key)) return key;
  }
}
