// A paste of many lines in the add bar (#184): one item for each line. The
// browser joins the lines of a paste in a one-line field ("milk" and "eggs"
// become "milkeggs"), thus the add bar reads the paste itself.
import { copyPlan } from "./copy-item";
import { isBlankName, nameKey } from "./names";
import { ITEM_NAME_MAX, type OpRequest } from "./ops";
import type { ItemRecord } from "./sync";

/** The name of a line, cut at ITEM_NAME_MAX, not in a character. */
function cutName(line: string): string {
  let name = line.trim();
  if (name.length <= ITEM_NAME_MAX) return name;
  name = name.slice(0, ITEM_NAME_MAX);
  // Do not keep half of a surrogate pair (an emoji, for example).
  if (/[\ud800-\udbff]$/.test(name)) name = name.slice(0, -1);
  return name.trim();
}

/**
 * The item names of a paste: one for each line with a visible character.
 * Null if there are fewer than 2 names: the browser does the paste.
 */
export function pastedNames(text: string): string[] | null {
  const names = text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map(cutName)
    .filter((name) => !isBlankName(name));
  return names.length >= 2 ? names : null;
}

export interface PastePlan {
  requests: OpRequest[];
  /** The names of the new items. */
  added: string[];
  /** The names that were checked off on the list: they are unchecked now. */
  unchecked: string[];
  /** The names that are on the list, unchecked: no change. */
  onList: string[];
}

/**
 * The ops for the names of a paste on `listId`. Each name obeys the dedupe
 * rules of an add, with the defaults (quantity 1, no notes, no URL, Auto
 * section): a name that is on the list gives no second item, and a checked
 * one is unchecked (as `add_items` of MCP). A name two times in the paste
 * is one item.
 */
export function pastePlan(
  names: readonly string[],
  listId: string,
  items: readonly ItemRecord[],
  newId: () => string = () => crypto.randomUUID(),
): PastePlan {
  const plan: PastePlan = {
    requests: [],
    added: [],
    unchecked: [],
    onList: [],
  };
  const seen = new Set<string>();
  for (const name of names) {
    const key = nameKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    const step = copyPlan(
      {
        name: name.trim(),
        quantity: 1,
        notes: "",
        url: "",
        section: null,
        sectionAuto: true,
      },
      listId,
      items,
      newId(),
    );
    plan.requests.push(...step.requests);
    if (step.kind === "add") plan.added.push(name);
    else if (step.kind === "uncheck") plan.unchecked.push(name);
    else plan.onList.push(name);
  }
  return plan;
}
