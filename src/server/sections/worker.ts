// The section worker. applyOps sends the IDs of the items that have no
// section ("unsorted" on the bus), and the worker asks Claude at once: no
// quiet time. A sweep is the fallback: items that a failed request or a
// restart left. A change of the store sections ("sections" on the bus)
// starts a sweep at once: it sorts again the names of an older version.
import "server-only";
import { and, eq, inArray, isNull, ne, notInArray, or } from "drizzle-orm";
import { getDb, type Db } from "@/db/client";
import { items, lists, nameSections } from "@/db/schema";
import { SECTION_NONE } from "@/shared/ops";
import { sectionKey } from "@/shared/section-key";
import { bus } from "../bus";
import { log } from "../log";
import { setAutoSections } from "../ops";
import { loadCatalog } from "./catalog";
import { MAX_BATCH, type Classifier, type ClassifierConfig } from "./classify";

export const SWEEP_MS = 30_000;
/** The first wait after a failure for a name. It doubles each time. */
export const RETRY_MS = 60_000;
export const MAX_RETRY_MS = 30 * 60_000;
/** The most requests at the same time. */
export const MAX_IN_FLIGHT = 2;
const WORKER_KEY = "shopping-lists.section-worker";

interface Entry {
  /** The sectionKey() of the item: its name and notes. */
  key: string;
  name: string;
  notes: string;
  list: string;
  /** When the name went in the queue. */
  since: number;
}

export interface SectionWorkerOptions {
  db?: Db;
  now?: () => number;
  classify: Classifier;
  /** For the log. */
  config?: ClassifierConfig;
}

export class SectionWorker {
  readonly #db: Db;
  readonly #now: () => number;
  readonly #classify: Classifier;
  readonly #config: ClassifierConfig | undefined;
  readonly #queue = new Map<string, Entry>();
  readonly #inFlight = new Set<string>();
  readonly #failed = new Map<string, { until: number; wait: number }>();
  readonly #running = new Set<Promise<void>>();

  constructor(options: SectionWorkerOptions) {
    this.#db = options.db ?? getDb();
    this.#now = options.now ?? Date.now;
    this.#classify = options.classify;
    this.#config = options.config;
  }

  /** Sort these items now. It does not throw. */
  add(itemIds: readonly string[]): void {
    try {
      if (itemIds.length === 0) return;
      const rows = this.#db
        .select({
          name: items.name,
          notes: items.notes,
          section: items.section,
          sectionAuto: items.sectionAuto,
          list: lists.name,
        })
        .from(items)
        .innerJoin(lists, eq(items.listId, lists.id))
        .where(inArray(items.id, [...itemIds]))
        .all();
      const catalog = loadCatalog(this.#db);
      if (catalog.keys.length === 0) return;
      for (const row of rows) {
        if (catalog.isValid(row.section)) continue;
        this.#enqueue({ ...row, key: sectionKey(row.name, row.notes) });
      }
      this.#pump();
    } catch (error) {
      log.error("sections", "add failed", {}, error);
    }
  }

  /**
   * Find each name that needs a section: live items with no valid section,
   * and names whose auto section is of an older version of the sections. It
   * does not throw.
   */
  sweep(): void {
    try {
      const now = this.#now();
      const catalog = loadCatalog(this.#db);
      // With no sections, there is nothing to sort into.
      if (catalog.keys.length === 0) return;
      const rows = this.#db
        .select({
          name: items.name,
          notes: items.notes,
          section: items.section,
          list: lists.name,
        })
        .from(items)
        .innerJoin(lists, eq(items.listId, lists.id))
        .where(and(isNull(items.deletedAt), isNull(lists.deletedAt)))
        .all();
      const stale = new Set(
        this.#db
          .select({ key: nameSections.nameKey })
          .from(nameSections)
          .where(
            and(
              eq(nameSections.auto, true),
              or(
                ne(nameSections.version, catalog.version),
                // The key of a deleted section.
                notInArray(nameSections.section, [
                  ...catalog.keys,
                  SECTION_NONE,
                ]),
              ),
            ),
          )
          .all()
          .map((r) => r.key),
      );
      for (const row of rows) {
        const key = sectionKey(row.name, row.notes);
        if (catalog.isValid(row.section) && !stale.has(key)) continue;
        const failed = this.#failed.get(key);
        if (failed && now < failed.until) continue;
        this.#enqueue({ ...row, key });
      }
      this.#pump();
    } catch (error) {
      log.error("sections", "sweep failed", {}, error);
    }
  }

  /** Wait for the requests that run now. For tests. */
  async idle(): Promise<void> {
    while (this.#running.size > 0) await Promise.all(this.#running);
  }

  #enqueue(row: Omit<Entry, "since">) {
    if (this.#queue.has(row.key) || this.#inFlight.has(row.key)) return;
    this.#queue.set(row.key, { ...row, since: this.#now() });
  }

  #pump() {
    while (this.#running.size < MAX_IN_FLIGHT && this.#queue.size > 0) {
      const batch = [...this.#queue.values()].slice(0, MAX_BATCH);
      for (const entry of batch) {
        this.#queue.delete(entry.key);
        this.#inFlight.add(entry.key);
      }
      const run = this.#run(batch).finally(() => {
        this.#running.delete(run);
        this.#pump();
      });
      this.#running.add(run);
    }
  }

  async #run(batch: Entry[]): Promise<void> {
    const started = this.#now();
    // The sections at the start of the request. Its answers get this
    // version: if the sections change in the meantime, the sweep sorts the
    // names again.
    const catalog = loadCatalog(this.#db);
    let sections: (string | null)[] | null = null;
    try {
      sections = await this.#classify(batch, catalog.sections);
    } catch (error) {
      log.error("sections", "classify threw", {}, error);
    }
    const claudeMs = this.#now() - started;
    try {
      const results: { key: string; section: string }[] = [];
      let missing = 0;
      batch.forEach((entry, i) => {
        const section = sections?.[i] ?? null;
        if (section && catalog.isValid(section)) {
          results.push({ key: entry.key, section });
          this.#failed.delete(entry.key);
        } else {
          missing++;
          this.#backoff(entry.key);
        }
      });
      const changed = setAutoSections(results, {
        db: this.#db,
        now: this.#now,
        version: catalog.version,
      });
      const end = this.#now();
      // Counts and times only: no names.
      log.info("sections", "classified", {
        model: this.#config?.model,
        thinking: this.#config
          ? this.#config.thinking
            ? "on"
            : "off"
          : undefined,
        items: batch.length,
        sorted: results.filter((r) => r.section !== "none").length,
        none: results.filter((r) => r.section === "none").length,
        failed: missing,
        changed,
        claude: claudeMs,
        total: end - Math.min(...batch.map((e) => e.since)),
        result: sections ? "written" : "failed",
      });
    } catch (error) {
      log.error("sections", "write failed", {}, error);
    } finally {
      for (const entry of batch) this.#inFlight.delete(entry.key);
    }
  }

  #backoff(key: string) {
    const wait = Math.min(
      (this.#failed.get(key)?.wait ?? RETRY_MS / 2) * 2,
      MAX_RETRY_MS,
    );
    this.#failed.set(key, { until: this.#now() + wait, wait });
  }
}

/**
 * Start the section worker in this process, one time: it listens on the
 * bus, and sweeps at the start and every SWEEP_MS. The server calls it at
 * boot (src/instrumentation-node.ts), only with ANTHROPIC_API_KEY.
 */
export function startSectionWorker(
  options: SectionWorkerOptions,
): SectionWorker {
  const KEY = Symbol.for(WORKER_KEY);
  const store = globalThis as typeof globalThis & { [KEY]?: SectionWorker };
  if (store[KEY]) return store[KEY];
  const worker = new SectionWorker(options);
  bus.on("unsorted", ({ itemIds }) => worker.add(itemIds));
  bus.on("sections", () => worker.sweep());
  worker.sweep();
  setInterval(() => worker.sweep(), SWEEP_MS).unref();
  store[KEY] = worker;
  log.info("sections", "started", {
    model: options.config?.model,
    thinking: options.config?.thinking ? "on" : "off",
  });
  return worker;
}
