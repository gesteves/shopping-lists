// The store section of item names, from Claude. One request sorts many
// names. The model is a setting (SECTIONS_MODEL), to compare Sonnet and
// Haiku. Each failure gives null for the names: the worker tries again.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { prompts } from "@/prompts";
import { SECTION_NONE } from "@/shared/ops";
import { requestStructured } from "../claude";
import { log } from "../log";
import type { Section } from "@/shared/sections";
import { FALLBACK_BETA } from "../notify/summarize";

export const MODELS = {
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
} as const;
export type SectionModel = (typeof MODELS)[keyof typeof MODELS];

/** The most names in one request. */
export const MAX_BATCH = 50;

export interface ClassifierConfig {
  model: SectionModel;
  /**
   * False turns thinking off: faster, maybe less correct. Sonnet 5.5 uses
   * `between_tools` for this, Haiku 5.5 uses `disabled`.
   */
  thinking: boolean;
}

/**
 * Sonnet with thinking off. On 216 sample names, Sonnet was more correct
 * than Haiku, with the same latency; thinking did not change the result,
 * and off costs less.
 */
export const DEFAULT_CONFIG: ClassifierConfig = {
  model: MODELS.sonnet,
  thinking: false,
};

/**
 * The config from SECTIONS_MODEL ("sonnet", "haiku", or a model ID of
 * MODELS) and SECTIONS_THINKING ("on" or "off"). A bad value gives the
 * default and a warning.
 */
export function configFromEnv(
  env: Record<string, string | undefined> = process.env,
): ClassifierConfig {
  const config = { ...DEFAULT_CONFIG };
  const model = env.SECTIONS_MODEL?.trim().toLowerCase();
  if (model) {
    const found =
      MODELS[model as keyof typeof MODELS] ??
      Object.values(MODELS).find((id) => id === model);
    if (found) config.model = found;
    else log.warn("boot", "bad SECTIONS_MODEL", { model: config.model });
  }
  const thinking = env.SECTIONS_THINKING?.trim().toLowerCase();
  if (thinking === "on") config.thinking = true;
  else if (thinking === "off") config.thinking = false;
  else if (thinking) log.warn("boot", "bad SECTIONS_THINKING", {});
  return config;
}

export interface ClassifyInput {
  name: string;
  /** The notes of the item, if any: they can tell the section. */
  notes?: string;
  /** The name of the list of the item: context for the model. */
  list: string;
}

/**
 * The section of each input, in the same order: a key, "none", or null
 * (no answer for it). Null for all if the request failed.
 */
export type Classifier = (
  inputs: readonly ClassifyInput[],
  /** The live sections now: the prompt and the answer keys. */
  sections: readonly Section[],
) => Promise<(string | null)[] | null>;

/** Send at most this much of the notes. */
export const MAX_NOTES = 200;

/** The model input: names and notes only, never IDs of rows. */
export function classifyInput(inputs: readonly ClassifyInput[]) {
  return {
    items: inputs.map((input, i) => {
      const notes = input.notes?.trim().slice(0, MAX_NOTES);
      return {
        id: i,
        name: input.name,
        ...(notes && { notes }),
        list: input.list,
      };
    }),
  };
}

/**
 * The answer: the name (label) of a section for each id, or null for "not
 * sold in a grocery store". The model sees no keys: a key does not change
 * on a rename, thus an old key can tell a wrong story. Labels are unique.
 */
function outputSchema(sections: readonly Section[]) {
  const labels = sections.map((s) => s.label) as [string, ...string[]];
  return z.object({
    results: z.array(
      z.object({ id: z.int(), section: z.enum(labels).nullable() }),
    ),
  });
}

/** The request parameters of a config. Exported for the tests. */
export function requestParams(config: ClassifierConfig) {
  const sonnet = config.model === MODELS.sonnet;
  return {
    model: config.model,
    // Thinking counts toward this limit. 50 results are about 1,500 tokens.
    max_tokens: config.thinking ? 8000 : 4000,
    ...(!config.thinking && {
      thinking: sonnet
        ? ({ type: "between_tools" } as const)
        : ({ type: "disabled" } as const),
    }),
    // Haiku 5.5 has no server-side refusal fallback.
    ...(sonnet && {
      betas: [FALLBACK_BETA],
      fallbacks: "default" as const,
    }),
  };
}

export interface ClassifierOptions {
  /** For tests. */
  client?: Pick<Anthropic, "beta">;
  apiKey?: string;
  config?: ClassifierConfig;
}

/** The classifier, or null without ANTHROPIC_API_KEY. */
export function createClassifier(
  options: ClassifierOptions = {},
): Classifier | null {
  const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY;
  const client =
    options.client ??
    (apiKey ? new Anthropic({ apiKey, timeout: 15_000, maxRetries: 1 }) : null);
  if (!client) return null;
  const config = options.config ?? configFromEnv();

  return async (inputs, sections) => {
    if (inputs.length === 0) return [];
    // The keys change when a person edits the sections: make the format
    // for each request.
    const format = betaZodOutputFormat(outputSchema(sections));
    const result = await requestStructured(client, "sections", {
      ...requestParams(config),
      output_config: { effort: "low", format },
      system: prompts.sectionClassifier.system(sections),
      messages: [
        { role: "user", content: JSON.stringify(classifyInput(inputs)) },
      ],
    });
    if (!result.output) {
      log.warn("sections", "no output", { reason: result.reason });
      return null;
    }
    const answers: (string | null)[] = inputs.map(() => null);
    const keys = new Map(sections.map((s) => [s.label, s.key]));
    for (const { id, section } of result.output.results) {
      if (id < 0 || id >= inputs.length) continue;
      answers[id] =
        section === null ? SECTION_NONE : (keys.get(section) ?? null);
    }
    return answers;
  };
}
