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
 * lists.". `withAi` adds "with AI" at the end (the inbox text of a change
 * through MCP, #216).
 */
export function renderFallback(
  events: ActivityEvent[],
  actorName: string,
  withAi = false,
): string {
  const lists = new Map(events.map((e) => [e.listId, e.snapshot.listName]));
  const text =
    events.length === 1
      ? renderEvent(events[0], actorName)
      : copy.push.burst(
          actorName,
          events.length,
          lists.size,
          [...lists.values()][0],
        );
  return withAi ? copy.push.withAi(text) : text;
}
