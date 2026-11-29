// The line under a list name, as the lists page of the app shows it
// (listLine in src/client/queries.ts). The MCP tool list_lists gives it
// (#204). The server has no "updating" state: a summary that is not for
// the items now gives the count.
import "server-only";
import { copy } from "@/copy";
import { SUMMARY_MIN_ITEMS, type SummaryItem } from "@/shared/summary";
import type { ListRecord } from "@/shared/sync";
import { summaryKey } from "./worker";

export function summaryLine(
  list: Pick<ListRecord, "summary" | "summaryKey">,
  unchecked: readonly SummaryItem[],
): string {
  if (unchecked.length === 0) return copy.lists.nothingToGet;
  if (unchecked.length < SUMMARY_MIN_ITEMS) {
    return copy.lists.names(unchecked.map((i) => i.name));
  }
  if (list.summary && list.summaryKey === summaryKey([...unchecked])) {
    return list.summary;
  }
  return copy.lists.remaining(unchecked.length);
}
