// The quantity of an item, from a text field (#104). This file imports only
// shared files.
/**
 * The largest quantity of the quantity field in the app (owner's choice).
 * The server accepts up to QUANTITY_MAX (src/shared/ops.ts): an old op in an
 * outbox, an item from MCP, and an "Add more" total can be larger.
 */
export const INPUT_QUANTITY_MAX = 99;

/**
 * The quantity for the text of a field: a whole number from 1 to
 * INPUT_QUANTITY_MAX. An empty field or a value that is not a number gives
 * `fallback`. A decimal goes down to a whole number.
 */
export function clampQuantity(raw: string, fallback: number): number {
  const text = raw.trim();
  const value = Number(text);
  if (text === "" || !Number.isFinite(value)) return fallback;
  return Math.min(INPUT_QUANTITY_MAX, Math.max(1, Math.floor(value)));
}
