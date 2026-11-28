// Compares the section classifier on Sonnet and Haiku, with thinking on
// and off: the accuracy on the samples (scripts/section-samples.ts) and
// the latency. It sends each name in its own request, as the app does for
// one add, and one batch of 50 names, as the app does for many. It skips
// name_sections. Each variant runs `--runs` times, to show the spread.
// Needs ANTHROPIC_API_KEY (.env.local is read). With the defaults it makes
// about 1,700 small API calls: about $2, nearly all of it for Sonnet.
//   npm run try:sections
//   npm run try:sections -- --models sonnet --thinking off --runs 1
//   npm run try:sections -- --set real
import { SECTIONS } from "../src/copy/sections";
import { MODELS, createClassifier } from "../src/server/sections/classify";
import { SAMPLES, type Sample } from "./section-samples";

// The log reads the level at each line: one line for each request is too
// much here.
process.env.LOG_LEVEL ??= "warn";

type Model = (typeof MODELS)[keyof typeof MODELS];

function arg(name: string, fallback: string): string[] {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] : fallback;
  return value.split(",").map((v) => v.trim().toLowerCase());
}

const models = arg("models", "sonnet,haiku").map((m) => {
  const id = MODELS[m as keyof typeof MODELS];
  if (!id) throw new Error(`Unknown model "${m}": use sonnet or haiku.`);
  return id as Model;
});
const thinkings = arg("thinking", "off,on").map((t) => {
  if (t !== "on" && t !== "off") throw new Error(`--thinking: on or off`);
  return t === "on";
});
const runs = Number(arg("runs", "2")[0]);
if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs: 1 or more");
const sets = arg("set", "basic,real,notes");
const samples = SAMPLES.filter((s) => sets.includes(s.set));
const CONCURRENCY = 4;
const BATCH = 50;

// A typo in an expected key would count as a wrong answer of the model.
const valid = new Set([...SECTIONS.map((s) => s.key), "none"]);
for (const sample of samples) {
  for (const key of [sample.expected].flat()) {
    if (!valid.has(key)) {
      throw new Error(`"${sample.name}": "${key}" is not a section key.`);
    }
  }
}

function ok(sample: Sample, section: string | null) {
  const expected = [sample.expected].flat();
  return section !== null && expected.includes(section);
}

function percentile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

async function pool<T, R>(inputs: readonly T[], fn: (input: T) => Promise<R>) {
  const results: R[] = new Array(inputs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < inputs.length) {
        const i = next++;
        results[i] = await fn(inputs[i]);
      }
    }),
  );
  return results;
}

const ms = (n: number) => `${Math.round(n)} ms`;

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("Set ANTHROPIC_API_KEY (or put it in .env.local).");
    process.exit(1);
  }
  console.log(
    `${samples.length} samples (${sets.join(", ")}), ${runs} run(s) for each variant`,
  );

  const summary: string[] = [];
  for (const model of models) {
    for (const thinking of thinkings) {
      const variant = `${model}, thinking ${thinking ? "on" : "off"}`;
      const classify = createClassifier({ config: { model, thinking } })!;
      console.log(`\n${variant}`);
      // A name that is wrong in a run, and the answers.
      const wrong = new Map<string, { sample: Sample; answers: string[] }>();

      for (let run = 1; run <= runs; run++) {
        const single = await pool(samples, async (sample) => {
          const started = performance.now();
          const result = await classify([sample]);
          return {
            sample,
            section: result?.[0] ?? null,
            ms: performance.now() - started,
          };
        });
        for (const r of single) {
          if (ok(r.sample, r.section)) continue;
          const entry = wrong.get(r.sample.name) ?? {
            sample: r.sample,
            answers: [],
          };
          entry.answers.push(r.section ?? "no answer");
          wrong.set(r.sample.name, entry);
        }
        const bySet = sets.map((set) => {
          const rows = single.filter((r) => r.sample.set === set);
          const right = rows.filter((r) => ok(r.sample, r.section)).length;
          return `${set} ${right}/${rows.length}`;
        });
        const times = single.map((r) => r.ms);

        const batch = samples.slice(-BATCH);
        const started = performance.now();
        const batchResult = await classify(batch);
        const batchMs = performance.now() - started;
        const batchOk = batch.filter((s, i) =>
          ok(s, batchResult?.[i] ?? null),
        ).length;

        const line = `${variant}, run ${run}: ${bySet.join(", ")} · one name: median ${ms(percentile(times, 0.5))}, p95 ${ms(percentile(times, 0.95))} · batch of ${batch.length}: ${ms(batchMs)}, ${batchOk}/${batch.length} correct`;
        console.log(`  ${line}`);
        summary.push(line);
      }

      for (const { sample, answers } of wrong.values()) {
        console.log(
          `  ✗ ${sample.name}${sample.notes ? ` [${sample.notes}]` : ""} (${sample.list}): ${answers.join(", ")} (expected ${[sample.expected].flat().join(" or ")})`,
        );
      }
    }
  }

  console.log("\nSummary");
  for (const line of summary) console.log(`  ${line}`);
}

void main();
