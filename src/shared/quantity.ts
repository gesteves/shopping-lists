// The quantity of an item, from a text field (#104). This file imports only
// shared files.
import { QUANTITY_MAX } from "./ops";

/**
 * The largest quantity of the quantity field in the app (owner's choice).
 * The server accepts up to QUANTITY_MAX (src/shared/ops.ts): an old op in an
 * outbox, an item from MCP, and an "Add more" total can be larger.
 */
export const INPUT_QUANTITY_MAX = 99;

/**
 * The maximum of a quantity field that opens with `start`: INPUT_QUANTITY_MAX,
 * or `start` if it is larger (#184). Thus a quantity of 120 from MCP does not
 * go down to 99 when the user taps "+". The server limit stays.
 */
export function stepperMax(start: number): number {
  return Math.min(QUANTITY_MAX, Math.max(INPUT_QUANTITY_MAX, start));
}

/**
 * The quantity for the text of a field: a whole number from 1 to `max`. An
 * empty field or a value that is not a number gives `fallback`. A decimal
 * goes down to a whole number.
 */
export function clampQuantity(
  raw: string,
  fallback: number,
  max: number = INPUT_QUANTITY_MAX,
): number {
  const text = raw.trim();
  const value = Number(text);
  if (text === "" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(value)));
}
