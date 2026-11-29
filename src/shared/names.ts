// Name normalization for dedupe (#5, #14). This file must import nothing.

/**
 * The dedupe key of an item name: Unicode NFC, trimmed, each run of white
 * space changed to one space, and lowercase. "  Oat   Milk " and "oat milk"
 * give the same key.
 */
export function nameKey(name: string): string {
  return name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * White space, controls, and characters that show nothing (zero-width
 * spaces and joiners, the BOM, the soft hyphen, variation selectors, Hangul
 * fillers), and the braille blank.
 */
const INVISIBLE = /^[\s\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]*$/u;

/**
 * True if a name has no visible character: for example, only zero-width
 * spaces. A trim does not remove them, thus the name rules (#184) refuse
 * such a name, in the app and in MCP.
 */
export function isBlankName(name: string): boolean {
  return INVISIBLE.test(name);
}
