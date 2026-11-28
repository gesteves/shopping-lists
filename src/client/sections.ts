// The store sections in the app: the valid keys, the section of a name
// from the local items, the groups of the list view, and the "Group by
// section" setting of each list on this device. See src/copy/sections.ts.
import { useSyncExternalStore } from "react";
import { SECTIONS, SORTED_SECTIONS, type Section } from "@/copy/sections";
import { nameKey } from "@/shared/names";
import { SECTION_NONE } from "@/shared/ops";
import { sectionKey } from "@/shared/section-key";
import type { ItemRecord } from "@/shared/sync";

const BY_KEY = new Map(SECTIONS.map((s) => [s.key, s]));

/** True if the value is a key of the file, or "none". */
export function isValidSection(value: string | null | undefined): boolean {
  return value != null && (value === SECTION_NONE || BY_KEY.has(value));
}

/** The section of the file, or undefined for "none", null, or an old key. */
export function sectionFor(value: string | null | undefined) {
  return value == null ? undefined : BY_KEY.get(value);
}

/**
 * The section of an item from the items on this device, as the server does
 * with name_sections, or null: a section that a person selected for the
 * name (any notes), then a section of the classifier for the same name and
 * notes (the newest).
 */
export function localSection(
  items: Iterable<ItemRecord>,
  name: string,
  notes: string,
): string | null {
  const key = sectionKey(name, notes);
  const nameOnly = nameKey(name);
  let picked: ItemRecord | undefined;
  let auto: ItemRecord | undefined;
  for (const item of items) {
    if (!isValidSection(item.section)) continue;
    if (item.sectionAuto === false) {
      if (nameKey(item.name) !== nameOnly) continue;
      if (!picked || item.updatedAt > picked.updatedAt) picked = item;
    } else if (sectionKey(item.name, item.notes) === key) {
      if (!auto || item.updatedAt > auto.updatedAt) auto = item;
    }
  }
  return (picked ?? auto)?.section ?? null;
}

/**
 * True if an item (checked or not) has a section of the file. If not, the
 * groups are only "Other": the list hides "Group by section" and shows no
 * groups. The checked items count, thus the switch stays while the
 * shopper checks off the last sorted item.
 */
export function hasSections(items: readonly ItemRecord[]): boolean {
  return items.some((item) => sectionFor(item.section) !== undefined);
}

export interface SectionGroup {
  /** The section, or null for "Other". */
  section: Section | null;
  items: ItemRecord[];
}

/**
 * The items in groups, by section label, and "Other" last: items
 * with "none", with no section yet, or with a key that the file no longer
 * has. Each group keeps the order of `items`. Empty groups are not there.
 */
export function groupBySection(items: readonly ItemRecord[]): SectionGroup[] {
  const groups = new Map<string, ItemRecord[]>();
  const other: ItemRecord[] = [];
  for (const item of items) {
    const section = sectionFor(item.section);
    if (!section) {
      other.push(item);
      continue;
    }
    const group = groups.get(section.key);
    if (group) group.push(item);
    else groups.set(section.key, [item]);
  }
  const result: SectionGroup[] = SORTED_SECTIONS.filter((s) =>
    groups.has(s.key),
  ).map((section) => ({ section, items: groups.get(section.key)! }));
  if (other.length > 0) result.push({ section: null, items: other });
  return result;
}

// "Group by section", for each list on this device (localStorage).

const STORAGE_KEY = "shopping-lists.group-by-section";

/** The IDs of the lists that show groups. Read from storage one time. */
let grouped: Set<string> | undefined;
const listeners = new Set<() => void>();

function read(): Set<string> {
  if (grouped) return grouped;
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "[]",
    );
    grouped = new Set(
      Array.isArray(value) ? value.filter((v) => typeof v === "string") : [],
    );
  } catch {
    grouped = new Set();
  }
  return grouped;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Save the setting of a list. Keep it here too: storage can refuse. */
export function setGroupBySection(listId: string, on: boolean) {
  const next = new Set(read());
  if (on) next.add(listId);
  else next.delete(listId);
  grouped = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Private mode: the setting stays for this page only.
  }
  listeners.forEach((listener) => listener());
}

/**
 * True if the list shows groups on this device. Undefined on the server and
 * while the page hydrates.
 */
export function useGroupBySection(listId: string): boolean | undefined {
  return useSyncExternalStore(
    subscribe,
    () => read().has(listId),
    () => undefined,
  );
}
