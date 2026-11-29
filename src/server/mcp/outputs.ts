// The stored outputs of MCP write calls (#178). See "Tools" in docs/PLAN.md.
//
// A call with an idempotency_key keeps its output. A retry with the same key
// and the same arguments gets that output again, before any lookup: the
// first call can delete or move the things that the lookup finds.
//
// Privacy: the stored output has no names, notes, URLs, section labels, or
// hints. Each such text becomes a marker: `{ $arg: path }` for a text that
// is in the arguments, or `{ $row: 1 }` for a text from a row. A retry fills
// in the text from the arguments, or from the item, list, or section row of
// the same object (now). No log line has an output.
//
// This is a write-path exception (CLAUDE.md): keepOutput() writes directly,
// not through applyOps. It writes in the transaction of the tool call.
import "server-only";
import { isDeepStrictEqual } from "node:util";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mcpOutputs, storeSections } from "@/db/schema";
import { loadCatalog } from "../sections/catalog";
import { readItemById, readListById } from "../queries";

type Path = (string | number)[];

/** The keys whose strings are text from a person or from Claude. */
const TEXT_KEYS = new Set([
  "name",
  "notes",
  "url",
  "label",
  "hints",
  "section_label",
  "not_found",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first path of each string in `value`. */
function stringPaths(value: unknown): Map<string, Path> {
  const paths = new Map<string, Path>();
  const walk = (node: unknown, path: Path) => {
    if (typeof node === "string") {
      if (!paths.has(node)) paths.set(node, path);
    } else if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, [...path, i]));
    } else if (isObject(node)) {
      for (const [k, v] of Object.entries(node)) walk(v, [...path, k]);
    }
  };
  walk(value, []);
  return paths;
}

/**
 * The output to store: each string that is in the arguments becomes an
 * `$arg` marker, and each other text becomes a `$row` marker. IDs, keys,
 * codes, numbers, and times stay.
 */
export function stripOutput(output: unknown, args: unknown): unknown {
  const paths = stringPaths(args);
  const walk = (node: unknown, text: boolean): unknown => {
    if (typeof node === "string") {
      const path = paths.get(node);
      if (path) return { $arg: path };
      return text ? { $row: 1 } : node;
    }
    if (Array.isArray(node)) return node.map((v) => walk(v, text));
    if (isObject(node)) {
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => [k, walk(v, TEXT_KEYS.has(k))]),
      );
    }
    return node;
  };
  return walk(output, false);
}

/** The rows that fillOutput() reads. Undefined: not there, or not visible. */
export interface OutputRows {
  item(id: string): { name: string; notes: string; url: string } | undefined;
  list(id: string): { name: string } | undefined;
  section(key: string): { label: string; hints: string[] } | undefined;
  sectionLabel(key: string): string | null;
}

class Unfilled extends Error {}

/**
 * The output from a stored output: the inverse of stripOutput(). Null if a
 * text cannot be filled in (for example, the purge removed the row).
 */
export function fillOutput(
  stored: unknown,
  args: unknown,
  rows: OutputRows,
): unknown {
  const fromArgs = (node: unknown): unknown => {
    if (isObject(node) && Array.isArray(node.$arg)) {
      let value: unknown = args;
      for (const step of node.$arg as Path) {
        value = (value as Record<string | number, unknown> | undefined)?.[step];
      }
      if (typeof value !== "string") throw new Unfilled();
      return value;
    }
    if (Array.isArray(node)) return node.map(fromArgs);
    if (isObject(node)) {
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => [k, fromArgs(v)]),
      );
    }
    return node;
  };

  const isRow = (v: unknown) => isObject(v) && v.$row === 1;
  /** The text of `field` of `node`, from the row of the object. */
  const text = (node: Record<string, unknown>, field: string, i?: number) => {
    let value: unknown;
    if (typeof node.item_id === "string") {
      if (field === "section_label") {
        value =
          typeof node.section === "string"
            ? rows.sectionLabel(node.section)
            : null;
      } else if (field === "name" || field === "notes" || field === "url") {
        value = rows.item(node.item_id)?.[field];
      }
    } else if (typeof node.list_id === "string" && field === "name") {
      value = rows.list(node.list_id)?.name;
    } else if (typeof node.section === "string") {
      const row = rows.section(node.section);
      if (field === "label") value = row?.label;
      if (field === "hints" && i !== undefined) value = row?.hints[i];
    }
    if (typeof value !== "string") throw new Unfilled();
    return value;
  };
  const fromRows = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fromRows);
    if (!isObject(node)) return node;
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => {
        if (isRow(v)) return [k, text(node, k)];
        if (Array.isArray(v) && v.some(isRow)) {
          return [k, v.map((e, i) => (isRow(e) ? text(node, k, i) : e))];
        }
        return [k, fromRows(v)];
      }),
    );
  };

  try {
    return fromRows(fromArgs(stored));
  } catch (error) {
    if (error instanceof Unfilled) return null;
    throw error;
  }
}

/** The rows for fillOutput(), as the user sees them now. */
function outputRows(db: Db, userId: string): OutputRows {
  let catalog: ReturnType<typeof loadCatalog> | undefined;
  return {
    item: (id) => readItemById(id, userId, db),
    list: (id) => readListById(id, userId, db),
    section: (key) =>
      db
        .select({ label: storeSections.label, hints: storeSections.hints })
        .from(storeSections)
        .where(eq(storeSections.key, key))
        .get(),
    sectionLabel: (key) => (catalog ??= loadCatalog(db)).label(key),
  };
}

/** The output of the call, or null if there is none (or it is unfilled). */
export function readOutput(
  db: Db,
  userId: string,
  callId: string,
  args: unknown,
): unknown {
  const row = db
    .select({ output: mcpOutputs.output })
    .from(mcpOutputs)
    .where(and(eq(mcpOutputs.callId, callId), eq(mcpOutputs.userId, userId)))
    .get();
  return row ? fillOutput(row.output, args, outputRows(db, userId)) : null;
}

/**
 * Keeps the output of the call. Call it in the transaction of the call. It
 * replaces an output that readOutput() could not fill in. If the rows now do
 * not give the same output (for example, two changes of one section in one
 * call), it keeps nothing: a retry then runs the tool again.
 */
export function keepOutput(
  db: Db,
  userId: string,
  callId: string,
  output: unknown,
  args: unknown,
): void {
  const stored = stripOutput(output, args);
  const filled = fillOutput(stored, args, outputRows(db, userId));
  if (!isDeepStrictEqual(filled, output)) return;
  db.insert(mcpOutputs)
    .values({ callId, userId, output: stored })
    .onConflictDoUpdate({
      target: mcpOutputs.callId,
      set: { output: stored, createdAt: new Date() },
    })
    .run();
}
