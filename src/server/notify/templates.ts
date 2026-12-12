// The text of a notification for one event (#16). See "Notification
// templates" in docs/PLAN.md. The sentences are in the dictionary
// (`push` in src/copy/en.ts). Keep them the same as the plan.
import { copy } from "@/copy";
import type { ActivityEvent } from "./types";

export { article } from "@/copy/en";

/** The sentence for one event. */
export function renderEvent(event: ActivityEvent, actorName: string): string {
  const s = event.snapshot;
  return copy.push.events[event.type]({
    who: actorName,
    list: s.listName,
    item: s.itemName ?? "",
    oldList: s.oldName ?? s.listName,
    fromList: s.fromListName ?? "",
  });
}

/**
 * The text when Claude gives none (#89): the sentence of the event for one
 * event, else "Sam made 3 changes to the “Costco” list." or "… to 2
 * lists.".
 */
export function renderFallback(
  events: ActivityEvent[],
  actorName: string,
): string {
  if (events.length === 1) return renderEvent(events[0], actorName);
  const lists = new Map(events.map((e) => [e.listId, e.snapshot.listName]));
  return copy.push.burst(
    actorName,
    events.length,
    lists.size,
    [...lists.values()][0],
  );
}

/**
 * The sentence with `suffix` (#222). Claude writes the suffix in its
 * sentence (#246). If the sentence does not have it (the fallback, or Claude
 * did not obey), put it before the last punctuation mark: "Sam added eggs
 * to the “Costco” list using Claude.". No suffix gives the sentence as it is.
 */
export function withSuffix(body: string, suffix: string | null): string {
  if (!suffix) return body;
  if (hasPhrase(body, suffix)) return body;
  const end = /[.!?…]+$/.exec(body)?.[0] ?? ".";
  const text = body.endsWith(end) ? body.slice(0, -end.length) : body;
  return `${text.trimEnd()} ${suffix}${end}`;
}

/**
 * True if `text` has `phrase` as full words, out of the list names in curly
 * quotes: the “Gifts for you” list does not have "for you".
 */
function hasPhrase(text: string, phrase: string): boolean {
  const words = phrase.trim().split(/\s+/).map(escapeRegExp).join("\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${words}(?![\\p{L}\\p{N}])`, "iu").test(
    text.replace(/“[^”]*”/g, "“”"),
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
