// The order of the items of a list (#226). The app, the MCP tools, and the
// MCP Apps view use it. This file imports nothing.

/** The fields that the order uses. */
export interface OrderedItem {
  id: string;
  name: string;
  checked: boolean;
  checkedAt: number | null;
  updatedAt: number;
}

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

/**
 * Unchecked items first, by name (A to Z, "Item 2" before "Item 10"). Then
 * the checked items, the last checked first. An item with no `checkedAt`
 * uses `updatedAt`.
 */
export function compareItems(a: OrderedItem, b: OrderedItem): number {
  if (a.checked !== b.checked) return a.checked ? 1 : -1;
  if (a.checked) {
    const diff = (b.checkedAt ?? b.updatedAt) - (a.checkedAt ?? a.updatedAt);
    if (diff !== 0) return diff;
  }
  return (
    collator.compare(a.name, b.name) ||
    (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** A sorted copy of `items`. */
export function sortItems<T extends OrderedItem>(items: readonly T[]): T[] {
  return [...items].sort(compareItems);
}
