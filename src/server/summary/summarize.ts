// A one-line summary from Claude of the unchecked items of a list. The lists
// page shows it under the list name. See "List summaries" in
// docs/PLAN.md. Each failure (an error, a timeout, a refusal, a bad answer)
// gives null: the worker tries again later, and the page shows the count.
import "server-only";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { prompts } from "@/prompts";
import type { SummaryItem } from "@/shared/summary";
import {
  FALLBACK_BETA,
  MODEL,
  claudeClient,
  requestStructured,
  type ClientOptions,
} from "../claude";
import { log } from "../log";
import { cleanLine } from "../notify/summarize";

/** The server cuts at this. It is more than `prompts.listSummary.length`. */
export const MAX_SUMMARY = 90;
/** Send at most this many items. A longer list is cut. */
export const MAX_ITEMS = 200;

const Summary = z.object({ summary: z.string() });

export type { SummaryItem };

/** The model input: names and quantities only, never IDs. */
export function summaryInput(listName: string, items: SummaryItem[]) {
  return {
    list: listName,
    items: items.slice(0, MAX_ITEMS).map((i) => ({
      name: i.name,
      quantity: i.quantity,
    })),
  };
}

export type ListSummarizer = (
  listName: string,
  items: SummaryItem[],
) => Promise<string | null>;

/**
 * The `summarize` function of the summary worker, or null without
 * ANTHROPIC_API_KEY.
 */
export function createListSummarizer(
  options: ClientOptions = {},
): ListSummarizer | null {
  const client = claudeClient(options, 10_000);
  if (!client) return null;

  return async (listName, items) => {
    const result = await requestStructured(client, "list-summary", {
      model: MODEL,
      // Thinking is always on and counts toward this limit.
      max_tokens: 4000,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: betaZodOutputFormat(Summary),
      },
      system: prompts.listSummary.system,
      messages: [
        {
          role: "user",
          content: JSON.stringify(summaryInput(listName, items)),
        },
      ],
    });
    const summary =
      result.output && cleanLine(result.output.summary, MAX_SUMMARY);
    if (summary) return summary;
    log.warn("summary", "not used", { reason: result.reason ?? "empty" });
    return null;
  };
}
