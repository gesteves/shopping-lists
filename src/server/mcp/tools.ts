// The MCP tools (#19). See "Tools" in docs/PLAN.md.
//
// Rules:
//   - Each write makes ops and calls applyOps with via "mcp". Thus an MCP
//     change merges, syncs, and notifies like a change in the app.
//   - Reads use src/server/queries.ts, and return live rows only.
//   - A tool takes a list (and an item) by ID or by name, case-insensitive.
//   - A business error (an unknown list, a deleted item) is a ToolError.
//     The server returns it as a result with isError: true.
//   - A write tool call runs in one transaction (runTool): it changes all
//     or nothing. A rejected op, or an op that must change and did not, is
//     a ToolError, and the call changes nothing.
//   - idempotency_key: the op IDs (and the IDs of new rows) come from the
//     key, the user, the arguments, and the position. The output of the call
//     is kept (outputs.ts). A retry with the same key and arguments gets it
//     again before any lookup, and changes nothing (#178).
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@/db/client";
import { ACTIVITY_VIA } from "@/db/schema";
import { copyPlan } from "@/shared/copy-item";
import { DAY_MS, expiresAt } from "@/shared/expiry";
import type { HlcClock } from "@/shared/hlc";
import { nameKey } from "@/shared/names";
import {
  ASK_COOLDOWN_MS,
  ASK_HOLD_MS,
  ITEM_NAME_MAX,
  LIST_NAME_MAX,
  SECTION_NONE,
  itemName,
  listName,
  notes as notesField,
  opSchema,
  quantity,
  sectionHints,
  sectionLabel,
  url as urlField,
  AGENT,
  VIA,
  type Agent,
  type OpInput,
  type Via,
} from "@/shared/ops";
import {
  SECTION_HINT_MAX,
  SECTION_HINTS_MAX,
  SECTION_LABEL_MAX,
  cleanHints,
  labelKey,
  newSectionKey,
  sortSections,
} from "@/shared/sections";
import type {
  ItemRecord,
  ListRecord,
  RejectReason,
  StoredResult,
} from "@/shared/sync";
import { getServerClock, SERVER_NODE } from "../clock";
import {
  HISTORY_ACTIONS,
  historyAction,
  historyItemNames,
  historyListName,
  historyListNames,
  readHistory,
  type HistoryCursor,
  type HistoryRow,
} from "../history";
import { applyOps, atomically } from "../ops";
import { keepOutput, readOutput } from "./outputs";
import { summaryLine } from "../summary/line";
import {
  loadCatalog,
  readSectionRows,
  type Catalog,
} from "../sections/catalog";
import {
  readAskedLists,
  readAskStates,
  readDeletedItems,
  readDeletedLists,
  readListById,
  readListItems,
  readListSeq,
  readLiveListRecords,
  readLiveLists,
  readPeople,
  readUsers,
  readSectionItemCounts,
  readUncheckedByList,
  searchLiveItems,
  type PersonRecord,
  type ServerItemRecord,
} from "../queries";

export interface ToolContext {
  db: Db;
  /** The token owner. MCP ops are recorded as this user. */
  userId: string;
  /** The OAuth client, for the log only. */
  clientId?: string;
  /** The agent of the OAuth client, or null if not known (#222). */
  clientAgent?: Agent | null;
  /**
   * The agent of this call (#222). The MCP ops record it. The default is
   * "ai".
   */
  agent?: Agent;
  /**
   * "app" for a tap of the person in the list view (#222: the view twins).
   * The default is "mcp".
   */
  via?: Via;
  clock?: HlcClock;
  now?: () => number;
}

/** A business error. The model reads `message`, thus make it helpful. */
export class ToolError extends Error {}

// --- shared schemas ----------------------------------------------------------

// A UUID is shorter than each name limit. The limit also keeps a long text
// out of the error messages, which quote the reference.
const listRef = z
  .string()
  .trim()
  .min(1)
  .max(LIST_NAME_MAX)
  .describe("The list_id, or the list name (case-insensitive)");
const itemRef = z
  .string()
  .trim()
  .min(1)
  .max(ITEM_NAME_MAX)
  .describe("The item_id, or the item name on that list (case-insensitive)");
const itemRefs = z
  .array(itemRef)
  .min(1)
  .max(100)
  .describe("Item IDs or item names on that list");
const idempotencyKey = z
  .string()
  .min(1)
  .max(200)
  .optional()
  .describe(
    "Optional. Send the same key when you retry the same call: the retry then changes nothing",
  );
const notes = notesField.describe(
  "Notes, such as a brand or a size. An empty string removes them",
);

const url = urlField.describe(
  "A link to a web page for the item, such as a product page. Only http and https URLs. An empty string removes it",
);

const SECTION_HELP =
  'The store section of the item, for the order of the shop: the key of a section of list_sections, or "none" for an item that a grocery store does not sell';

const sectionIn = z
  .string()
  .trim()
  .min(1)
  .max(SECTION_LABEL_MAX)
  .describe(
    `${SECTION_HELP}. The label of a section is good too. "auto" lets the app select it. Leave it out to let the app select it for a new item`,
  );

/**
 * The op value of a section of the input: null for "auto", "none", or the
 * key of a live section (by key or label, case-insensitive). Else a
 * ToolError with the sections.
 */
function sectionArg(catalog: Catalog, value: string): string | null {
  const key = labelKey(value);
  if (key === "auto") return null;
  if (key === SECTION_NONE) return SECTION_NONE;
  const found =
    catalog.sections.find((s) => s.key === value.toLowerCase()) ??
    catalog.sections.find((s) => labelKey(s.label) === key);
  if (found) return found.key;
  throw new ToolError(
    `No store section matches “${value}”. Nothing was changed. Use "auto", "none", or one of: ${catalog.sections
      .map((s) => `${s.key} (${s.label})`)
      .join(", ")}.`,
  );
}

const listOut = z.object({ list_id: z.string(), name: z.string() });
const privateOut = z
  .boolean()
  .describe(
    "True if the list is private: only the user of this connection sees it, and it sends no notifications",
  );
const itemOut = z.object({
  item_id: z.string(),
  name: z.string(),
  quantity: z.int(),
  notes: z.string(),
  url: z.string().describe("A link to a web page for the item, or empty"),
  checked: z.boolean(),
  checked_at: z.iso
    .datetime()
    .nullable()
    .describe(
      "When someone checked the item off (got it). Null if it is not checked",
    ),
  unchecked_at: z.iso
    .datetime()
    .nullable()
    .describe(
      "When the item last went back on the list: someone unchecked it, or added, changed, or moved it while it was checked. Null if it is checked, or if no one unchecked it",
    ),
  out_of_stock: z
    .boolean()
    .describe("True if someone marked the item out of stock at the store"),
  section: z
    .string()
    .nullable()
    .describe(`${SECTION_HELP}. Null if it is not sorted yet`),
  section_label: z
    .string()
    .nullable()
    .describe(
      'The name of the section to show to the user, such as "Dairy, Cheese & Eggs". Null if it is not sorted yet',
    ),
});
const versionOut = z
  .string()
  .describe(
    "Changes when the list, its items, or the store sections change. Only the list view uses it",
  );
const addedOut = z.object({ by: z.string(), at: z.iso.datetime() });
/** The MCP client of a change through MCP (#222). */
const agentOut = z
  .enum(AGENT)
  .optional()
  .describe(
    "Only for mcp: the AI assistant: claude, chatgpt, or ai (another assistant, or one that is not known)",
  );
const changedOut = addedOut.extend({
  via: z
    .enum(VIA)
    .describe(
      "How the change was made: app (in the app) or mcp (through an AI assistant over MCP, as this one)",
    ),
  agent: agentOut,
});

/** The `agent` of an output: only for a change through MCP (#222). */
function agentField(via: string, agent: Agent | null) {
  return via === "mcp" ? { agent: agent ?? ("ai" as const) } : {};
}

// --- helpers -------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A UUID from a hash. Version 8 (custom), RFC 9562 variant. */
function derivedUuid(...parts: string[]): string {
  const hex = createHash("sha256").update(parts.join("\u0000")).digest("hex");
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

/** JSON with the object keys in order, thus equal values give equal text. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Makes the IDs of one tool call: random, or from the idempotency key. The
 * hash has the arguments too (#101): the same key with different arguments
 * gives new IDs, thus it makes the change, or gives an error. A retry with
 * the same key and the same arguments gives the same IDs ("duplicate").
 */
function idMaker(
  ctx: ToolContext,
  tool: string,
  input: { idempotency_key?: string },
) {
  const { idempotency_key: key, ...args } = input;
  const argsHash = key
    ? createHash("sha256").update(canonicalJson(args)).digest("hex")
    : "";
  return (kind: string, index = 0) =>
    key
      ? derivedUuid(ctx.userId, tool, key, argsHash, kind, String(index))
      : randomUUID();
}

function quoteNames(names: string[]): string {
  return names.map((n) => `“${n}”`).join(", ");
}

/**
 * The version of a list for the list view (#204): the last seq of the list
 * and its items, and the version of the store sections (a rename changes
 * the section labels).
 */
function listVersion(ctx: ToolContext, list: ListRecord): string {
  return `${readListSeq(list, ctx.db)}.${loadCatalog(ctx.db).version}`;
}

/** The live list for a reference, or a ToolError. */
export function resolveList(ctx: ToolContext, ref: string): ListRecord {
  if (UUID.test(ref)) {
    const list = readListById(ref.toLowerCase(), ctx.userId, ctx.db);
    if (list && list.deletedAt === null) return list;
    if (list) {
      throw new ToolError(
        `The list “${list.name}” was deleted. Bring it back with restore_list first.`,
      );
    }
  }
  const live = readLiveListRecords(ctx.userId, ctx.db);
  const key = nameKey(ref);
  const matches = live.filter((l) => nameKey(l.name) === key);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ToolError(
      `More than one list is named “${ref}”. Use a list_id: ${matches
        .map((l) => l.id)
        .join(", ")}.`,
    );
  }
  const deleted = readDeletedLists(ctx.userId, ctx.db).find(
    (l) => nameKey(l.name) === key,
  );
  if (deleted) {
    throw new ToolError(
      `The list “${deleted.name}” was deleted. Bring it back with restore_list first.`,
    );
  }
  throw new ToolError(
    live.length === 0
      ? `No list matches “${ref}”. There are no lists yet: make one with create_list.`
      : `No list matches “${ref}”. The lists are: ${quoteNames(live.map((l) => l.name))}.`,
  );
}

/** The live items for the references, in the same order, or a ToolError. */
function resolveItems(
  ctx: ToolContext,
  list: ListRecord,
  refs: string[],
): ServerItemRecord[] {
  const items = readListItems(list.id, ctx.db);
  const missing: string[] = [];
  const found = refs.flatMap((ref) => {
    const byId = UUID.test(ref)
      ? items.find((i) => i.id === ref.toLowerCase())
      : undefined;
    if (byId) return [byId];
    const key = nameKey(ref);
    const byName = items.filter((i) => nameKey(i.name) === key);
    if (byName.length === 1) return byName;
    if (byName.length > 1) {
      throw new ToolError(
        `More than one item on “${list.name}” is named “${ref}”. Use an item_id: ${byName
          .map((i) => i.id)
          .join(", ")}.`,
      );
    }
    missing.push(ref);
    return [];
  });
  if (missing.length > 0) {
    throw new ToolError(
      `Not on “${list.name}”: ${quoteNames(missing)}. Nothing was changed. Call get_list to see its items.`,
    );
  }
  // One item can match two references. Change it one time.
  return [...new Map(found.map((i) => [i.id, i])).values()];
}

/**
 * A list for restore_list (#162): a deleted list that the purge did not
 * remove, or a live list (`live`: nothing to restore, for example a retry).
 * For a name, a deleted list comes first, the last delete first.
 */
function resolveDeletedList(
  ctx: ToolContext,
  ref: string,
): { list: ListRecord; live: boolean } {
  const gone =
    'A deleted list stays for 30 days, then it is gone. Call get_history with actions ["list_deleted"] to see the deleted lists.';
  if (UUID.test(ref)) {
    const list = readListById(ref.toLowerCase(), ctx.userId, ctx.db);
    const live = list?.deletedAt === null;
    // A deleted list only while readDeletedLists gives it (#179).
    if (
      list &&
      (live ||
        readDeletedLists(ctx.userId, ctx.db).some((l) => l.id === list.id))
    ) {
      return { list, live };
    }
    throw new ToolError(
      `No list has the list_id ${ref.toLowerCase()}. ${gone}`,
    );
  }
  const key = nameKey(ref);
  const deleted = readDeletedLists(ctx.userId, ctx.db).find(
    (l) => nameKey(l.name) === key,
  );
  if (deleted) return { list: deleted, live: false };
  const live = readLiveListRecords(ctx.userId, ctx.db).filter(
    (l) => nameKey(l.name) === key,
  );
  if (live.length === 1) return { list: live[0], live: true };
  if (live.length > 1) {
    throw new ToolError(
      `More than one list is named “${ref}”, and none of them is deleted.`,
    );
  }
  throw new ToolError(`No deleted list matches “${ref}”. ${gone}`);
}

/** True if a checked item expires (#112) in the next day. */
function expiresSoon(item: ItemRecord, now: number): boolean {
  return (
    item.checked &&
    item.checkedAt !== null &&
    expiresAt(item.checkedAt) <= now + DAY_MS
  );
}

// --- history (#152) -------------------------------------------------------------

const CURSOR = /^(\d{1,15})\.(\d{1,15})$/;

function toCursor(row: HistoryRow): string {
  return `${row.opAt.getTime()}.${row.id}`;
}

function fromCursor(text: string): HistoryCursor {
  const match = CURSOR.exec(text);
  if (!match) {
    throw new ToolError(
      "The cursor is not valid. Send the next_cursor of the last get_history result, with the same filters.",
    );
  }
  return { opAt: Number(match[1]), id: Number(match[2]) };
}

/** A list for get_history: a live list, or one in the history only. */
function resolveHistoryList(
  ctx: ToolContext,
  ref: string,
): { id: string; name: string } {
  // Read the history only when no live list matches (#183): it can be
  // long.
  if (UUID.test(ref)) {
    const id = ref.toLowerCase();
    const name =
      readListById(id, ctx.userId, ctx.db)?.name ??
      historyListName(id, ctx.userId, ctx.db);
    if (name !== undefined) return { id, name };
    throw new ToolError(
      `No list, now or in the history, has the list_id ${id}.`,
    );
  }
  const key = nameKey(ref);
  const live = readLiveListRecords(ctx.userId, ctx.db);
  const liveMatches = live.filter((l) => nameKey(l.name) === key);
  const matches =
    liveMatches.length > 0
      ? liveMatches.map((l) => ({ id: l.id, name: l.name }))
      : [
          ...new Map(
            historyListNames(ctx.userId, ctx.db)
              .filter((l) => l.name !== null && nameKey(l.name) === key)
              .map((l) => [l.listId, { id: l.listId, name: l.name }]),
          ).values(),
        ];
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new ToolError(
      `More than one list is named “${ref}”. Use a list_id: ${matches
        .map((l) => l.id)
        .join(", ")}.`,
    );
  }
  throw new ToolError(
    `No list, now or in the history, matches “${ref}”. The lists are: ${quoteNames(live.map((l) => l.name))}.`,
  );
}

/**
 * The item IDs for a reference on a list, for get_history: the live items
 * and the items in the history with that name. One name can be more than
 * one item: for example an item that someone deleted and added again.
 */
function resolveHistoryItems(
  ctx: ToolContext,
  list: { id: string; name: string },
  ref: string,
): string[] {
  const old = historyItemNames(list.id, ctx.userId, ctx.db);
  const live = readListItems(list.id, ctx.db);
  if (UUID.test(ref)) {
    const id = ref.toLowerCase();
    if (live.some((i) => i.id === id) || old.some((i) => i.itemId === id)) {
      return [id];
    }
  } else {
    const key = nameKey(ref);
    const ids = new Set([
      ...live.filter((i) => nameKey(i.name) === key).map((i) => i.id),
      ...old
        .filter((i) => i.name !== null && nameKey(i.name) === key)
        .map((i) => i.itemId),
    ]);
    if (ids.size > 0) return [...ids];
  }
  throw new ToolError(
    `No item “${ref}” is on “${list.name}” or in its history. Call get_history with only the list to see its changes.`,
  );
}

/**
 * The user ID for "me" or a name (the full name, or the first word). The
 * name is the display name or the Google name (#212).
 */
function resolvePerson(ctx: ToolContext, ref: string): string {
  const key = nameKey(ref);
  if (key === "me") return ctx.userId;
  const users = readPeople(ctx.db);
  const names = (u: PersonRecord) => [nameKey(u.name), nameKey(u.googleName)];
  const full = users.filter((u) => names(u).includes(key));
  const first = users.filter((u) =>
    names(u).some((n) => n.split(" ")[0] === key),
  );
  const matches = full.length > 0 ? full : first;
  if (matches.length === 1) return matches[0].id;
  throw new ToolError(
    `${matches.length > 1 ? "More than one person" : "No person"} matches “${ref}”. Use "me", or one of: ${quoteNames(users.map((u) => u.name))}.`,
  );
}

function fromTo<T extends z.ZodType>(value: T) {
  return z.object({
    from: value.nullable().describe("The value before, or null if not known"),
    to: value,
  });
}

const historyEntryOut = z.object({
  at: z.iso
    .datetime()
    .describe("When the change was made, on the device of the person"),
  by: z
    .string()
    .nullable()
    .describe(
      "The person. Null for an automatic change: the delete of an item that stayed checked for 30 days",
    ),
  via: z
    .enum(ACTIVITY_VIA)
    .describe(
      "How the change was made: app (in the app), mcp (through an AI assistant over MCP, as this one), or system (an automatic change)",
    ),
  agent: agentOut,
  action: z.enum(HISTORY_ACTIONS),
  list_id: z.string(),
  list_name: z.string().describe("The name of the list at the time"),
  item_id: z.string().nullable(),
  item_name: z.string().nullable().describe("The name of the item at the time"),
  changes: z
    .object({
      name: fromTo(z.string()),
      quantity: fromTo(z.int()),
      notes: fromTo(z.string()),
      url: fromTo(z.string()),
    })
    .partial()
    .optional()
    .describe("edited: the fields that changed"),
  from_list_id: z.string().optional().describe("moved: the list before"),
  from_list_name: z.string().optional().describe("moved: the list before"),
  added_again: z
    .boolean()
    .optional()
    .describe(
      "unchecked: someone added the name again while it was checked, and that unchecked it",
    ),
  also_unchecked: z
    .boolean()
    .optional()
    .describe("The change also unchecked the item"),
  also_in_stock: z
    .boolean()
    .optional()
    .describe("The change also marked the item in stock"),
  count: z
    .int()
    .optional()
    .describe(
      "Old rows of a check all, uncheck all, or clear checked: the number of items",
    ),
});

function toHistoryEntry(
  row: HistoryRow,
  names: Map<string, string>,
): z.output<typeof historyEntryOut> {
  const s = row.snapshot;
  const action = historyAction(row.type, s);
  const entry: z.output<typeof historyEntryOut> = {
    at: iso(row.opAt.getTime()),
    by: row.actorId === null ? null : (names.get(row.actorId) ?? "Someone"),
    via: row.via,
    ...agentField(row.via, row.agent),
    action,
    list_id: row.listId,
    list_name: s.listName,
    item_id: row.itemId,
    item_name: s.itemName ?? null,
  };
  if (row.type === "updateItem") {
    const changes: NonNullable<typeof entry.changes> = {};
    if (s.oldName !== undefined && s.itemName !== undefined) {
      changes.name = { from: s.oldName, to: s.itemName };
    }
    if (s.quantity !== undefined) {
      changes.quantity = { from: s.oldQuantity ?? null, to: s.quantity };
    }
    if (s.notes !== undefined) {
      changes.notes = { from: s.oldNotes ?? null, to: s.notes };
    }
    if (s.url !== undefined) {
      changes.url = { from: s.oldUrl ?? null, to: s.url };
    }
    entry.changes = changes;
  }
  if (row.type === "renameList" && s.oldName !== undefined) {
    entry.changes = { name: { from: s.oldName, to: s.listName } };
  }
  if (s.fromListId !== undefined) entry.from_list_id = s.fromListId;
  if (s.fromListName !== undefined) entry.from_list_name = s.fromListName;
  if (row.type === "addItem" && s.unchecked) entry.added_again = true;
  else if (s.unchecked && action !== "unchecked") entry.also_unchecked = true;
  if (s.inStock) entry.also_in_stock = true;
  if (s.count !== undefined) entry.count = s.count;
  return entry;
}

type OpSpec = Pick<OpInput, "type" | "args">;

/** The text when an op that must change did not change (#178). */
export const NOT_CHANGED =
  "A newer change from a device came first. Nothing was changed. Read the list (get_list) or the sections (list_sections) again, and try again in a few minutes.";

/**
 * Applies the ops for the caller with via "mcp" (or `ctx.via`), and the
 * agent of the call. One result per op: the
 * first result for a duplicate. `mustChange` (all ops, or these op types):
 * the tool tells that the op changed something, thus `changed: false` is an
 * error. A rejected op is an error too. runTool() then rolls back all the
 * ops of the call, thus the error says that nothing was changed.
 */
function apply(
  ctx: ToolContext,
  ids: ReturnType<typeof idMaker>,
  specs: OpSpec[],
  mustChange: boolean | readonly OpSpec["type"][] = false,
): StoredResult[] {
  const clock = ctx.clock ?? getServerClock();
  const ops = specs.map((spec, i) =>
    opSchema.parse({
      ...spec,
      opId: ids("op", i),
      clientId: SERVER_NODE,
      hlc: clock.now(),
    }),
  );
  const { results } = applyOps({ id: ctx.userId }, ctx.via ?? "mcp", ops, {
    db: ctx.db,
    clock,
    now: ctx.now,
    agent: ctx.agent ?? "ai",
  });
  const stored = results.map((r) =>
    r.status === "duplicate" ? r.original : r,
  );
  stored.forEach((result, i) => {
    if (result.status === "rejected") {
      throw new ToolError(`${REJECTED[result.reason]} Nothing was changed.`);
    }
    const must =
      typeof mustChange === "boolean"
        ? mustChange
        : mustChange.includes(specs[i].type);
    // A merge is not a change of the add: the tools tell "already_on_list".
    if (must && result.status === "applied" && !result.changed) {
      throw new ToolError(NOT_CHANGED);
    }
  });
  return stored;
}

/** The item count of a result: the items that the op changed. */
function countOf(result: StoredResult): number {
  return result.status === "applied" ? (result.count ?? 0) : 0;
}

const REJECTED: Record<RejectReason, string> = {
  list_not_found: "The list does not exist. Call list_lists to see the lists.",
  list_deleted: "The list was deleted.",
  list_exists: "A list with this ID exists. Try again without the same key.",
  item_not_found: "The item does not exist. Call get_list to see the items.",
  item_exists: "An item with this ID exists. Try again without the same key.",
  clock_ahead: "The server clock is not ready. Try again in a minute.",
  op_conflict:
    "This change has the ID of a change of another user. Try again with a new idempotency_key.",
  not_owner: "Only the person who made the list can make it private or shared.",
  privacy_mismatch:
    "An item cannot move between a private list and a shared list. Copy it to the other list with copy_items instead, and delete it here if the user wants.",
  section_not_found:
    "The store section does not exist. Call list_sections to see the sections.",
  section_exists:
    "A different store section has this key or this label. Call list_sections, and try again.",
  not_admin:
    "Only an admin can change the store sections. Tell the user; do not try again.",
};

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function toItemOut(item: ServerItemRecord, catalog: Catalog) {
  return {
    item_id: item.id,
    name: item.name,
    quantity: item.quantity,
    notes: item.notes,
    url: item.url,
    checked: item.checked,
    checked_at: item.checkedAt === null ? null : iso(item.checkedAt),
    unchecked_at: item.uncheckedAt === null ? null : iso(item.uncheckedAt),
    out_of_stock: item.outOfStockAt !== null,
    section: catalog.isValid(item.section) ? item.section! : null,
    section_label: catalog.label(item.section),
  };
}

/**
 * The output of each item as it is after the write: an item that the write
 * removed from the list keeps its values from before.
 */
function itemsAfter(ctx: ToolContext, listId: string) {
  const now = new Map(readListItems(listId, ctx.db).map((i) => [i.id, i]));
  const catalog = loadCatalog(ctx.db);
  return (item: ServerItemRecord) =>
    toItemOut(now.get(item.id) ?? item, catalog);
}

// --- store sections ----------------------------------------------------------

type SectionRow = ReturnType<typeof readSectionRows>[number];

/** The most sections in one call of a section tool. */
export const SECTIONS_PER_CALL = 50;

const sectionRef = z
  .string()
  .trim()
  .min(1)
  .max(SECTION_LABEL_MAX)
  .describe("The key of the section, or its label (case-insensitive)");
const sectionRefs = z.array(sectionRef).min(1).max(SECTIONS_PER_CALL);
const hintList = z
  .array(z.string().trim().min(1).max(SECTION_HINT_MAX))
  .max(SECTION_HINTS_MAX);
const sectionOut = z.object({
  section: z
    .string()
    .describe(
      "The key of the section: a fixed ID from its first label. It does not change on a rename: go by the label and the hints",
    ),
  label: z.string().describe("The name of the section to show to the user"),
  hints: z
    .array(z.string())
    .describe("What the section has. The app uses them to sort the items"),
});

/** The section for a reference among `rows`: by key, then by label. */
function findSection(
  rows: readonly SectionRow[],
  ref: string,
): SectionRow | undefined {
  const key = labelKey(ref);
  return (
    rows.find((r) => r.key === ref.toLowerCase()) ??
    rows.find((r) => labelKey(r.label) === key)
  );
}

interface SectionValues {
  key: string;
  label: string;
  hints: string[];
}

function toSectionOut(row: SectionValues) {
  return { section: row.key, label: row.label, hints: row.hints };
}

const sectionUpdateOut = sectionOut.extend({
  result: z.enum([
    "updated",
    "unchanged",
    "not_found",
    "label_taken",
    "too_many_hints",
  ]),
});
const sectionRestoreOut = sectionOut.extend({
  result: z.enum(["restored", "not_deleted", "not_found", "label_taken"]),
});

// --- the tools -------------------------------------------------------------------

interface Annotations {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface ToolDef<
  I extends z.ZodObject = z.ZodObject,
  O extends z.ZodObject = z.ZodObject,
> {
  name: string;
  title: string;
  description: string;
  scope: "lists:read" | "lists:write";
  /**
   * True for a tool that only an admin gets (#201): the server does not
   * register it for another user. applyOps checks again (`not_admin`).
   */
  adminOnly?: boolean;
  /**
   * True for a tool that opens the list view in a host that supports MCP
   * Apps (#204, src/server/mcp/view.ts). The output stays the same.
   */
  view?: true;
  /**
   * True for the tool that Claude opens from its Artifacts page (the global
   * entry point, ENTRY_POINT_META). The tool must have `view: true` and
   * only optional inputs: the host calls it with `{}`.
   */
  entryPoint?: true;
  /**
   * True for a tool that only the list view calls (#204): the host does not
   * show it to Claude (`_meta.ui.visibility`). Its calls log at debug.
   */
  appOnly?: true;
  annotations: Annotations;
  input: I;
  output: O;
  run: (ctx: ToolContext, args: z.output<I>) => z.output<O>;
}

function defineTool<I extends z.ZodObject, O extends z.ZodObject>(
  def: ToolDef<I, O>,
): ToolDef<I, O> {
  return def;
}

/**
 * Runs a tool with arguments that passed its input schema. A write runs in
 * one transaction: a ToolError rolls back all its ops. With an
 * idempotency_key, the first output of the same call comes back before any
 * lookup (#178), else the output is kept for a retry.
 */
export function runTool(
  ctx: ToolContext,
  tool: ToolDef,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (tool.scope !== "lists:write") return tool.run(ctx, args);
  return atomically(ctx.db, () => {
    const key = args.idempotency_key;
    const callId =
      typeof key === "string"
        ? idMaker(ctx, tool.name, { ...args, idempotency_key: key })("call")
        : undefined;
    if (callId) {
      const kept = readOutput(ctx.db, ctx.userId, callId);
      if (kept) return kept;
    }
    const output = tool.run(ctx, args);
    if (callId) keepOutput(ctx.db, ctx.userId, callId, output);
    return output;
  });
}

const READ = { readOnlyHint: true } as const;

/** The annotations of a write tool. */
function write(destructive: boolean, idempotent: boolean): Annotations {
  return {
    readOnlyHint: false,
    destructiveHint: destructive,
    idempotentHint: idempotent,
  };
}

/** The tools, in the order of tools/list. */
const MODEL_TOOLS = [
  defineTool({
    name: "list_lists",
    // The title of the tile on the Artifacts page of Claude.
    title: "All lists",
    description:
      "All shopping lists, by name, with the number of items and of unchecked items, and a short line of what to get. It includes the private lists of the user.",
    scope: "lists:read",
    view: true,
    entryPoint: true,
    annotations: READ,
    input: z.object({}),
    output: z.object({
      lists: z.array(
        listOut.extend({
          private: privateOut,
          items: z.int(),
          unchecked: z.int(),
          summary: z
            .string()
            .describe(
              'What to get, as the app shows it under the list name: a short summary of the unchecked items, the name of the one item, a count, or "Nothing to get"',
            ),
        }),
      ),
    }),
    run: (ctx) => {
      const live = readLiveLists(ctx.userId, ctx.db);
      const unchecked = readUncheckedByList(
        live.map((l) => l.list.id),
        ctx.db,
      );
      return {
        lists: live.map((l) => ({
          list_id: l.list.id,
          name: l.list.name,
          private: l.list.private,
          items: l.itemCount,
          unchecked: l.uncheckedCount,
          summary: summaryLine(l.list, unchecked.get(l.list.id) ?? []),
        })),
      };
    },
  }),

  defineTool({
    name: "get_list",
    title: "Get a shopping list",
    description:
      "The items of one list: unchecked first, by name (A to Z), then checked, the most recently checked first. Each item says who added it and who changed it last, and when, and when it was checked off or unchecked.",
    scope: "lists:read",
    view: true,
    annotations: READ,
    input: z.object({
      list: listRef,
      include_checked: z
        .boolean()
        .default(true)
        .describe("False to get only the unchecked items"),
    }),
    output: listOut.extend({
      private: privateOut,
      version: versionOut,
      items: z.array(
        itemOut.extend({ added: addedOut, last_changed: changedOut }),
      ),
    }),
    run: (ctx, { list: ref, include_checked }) => {
      const list = resolveList(ctx, ref);
      const names = new Map(readUsers(ctx.db).map((u) => [u.id, u.name]));
      const who = (id: string) => names.get(id) ?? "Someone";
      const items = readListItems(list.id, ctx.db).filter(
        (i) => include_checked || !i.checked,
      );
      const catalog = loadCatalog(ctx.db);
      return {
        list_id: list.id,
        name: list.name,
        private: list.private,
        version: listVersion(ctx, list),
        items: items.map((item) => ({
          ...toItemOut(item, catalog),
          added: { by: who(item.createdBy), at: iso(item.createdAt) },
          last_changed: {
            by: who(item.updatedBy),
            via: item.updatedVia,
            ...agentField(item.updatedVia, item.updatedAgent ?? null),
            at: iso(item.updatedAt),
          },
        })),
      };
    },
  }),

  defineTool({
    name: "list_version",
    title: "Get the version of a list",
    description:
      "For the list view only: a value that changes when the list or its items change. The view calls it to know when to load the list again.",
    scope: "lists:read",
    appOnly: true,
    annotations: READ,
    input: z.object({ list: listRef }),
    output: listOut.pick({ list_id: true }).extend({ version: versionOut }),
    run: (ctx, { list: ref }) => {
      const list = resolveList(ctx, ref);
      return { list_id: list.id, version: listVersion(ctx, list) };
    },
  }),

  defineTool({
    name: "search_items",
    title: "Search items",
    description:
      "Find items on all lists whose name contains the text (case-insensitive). At most 50 results, unchecked first.",
    scope: "lists:read",
    annotations: READ,
    input: z.object({ query: z.string().trim().min(1).max(ITEM_NAME_MAX) }),
    output: z.object({
      items: z.array(
        itemOut.extend({ list_id: z.string(), list_name: z.string() }),
      ),
    }),
    run: (ctx, { query }) => {
      const catalog = loadCatalog(ctx.db);
      return {
        items: searchLiveItems(nameKey(query), 50, ctx.userId, ctx.db).map(
          (r) => ({
            ...toItemOut(r.item, catalog),
            list_id: r.item.listId,
            list_name: r.listName,
          }),
        ),
      };
    },
  }),

  defineTool({
    name: "get_history",
    title: "Get the history of changes",
    description:
      'The changes to the lists and items: who did what, and when, the last change first. It includes deleted lists and items. Each filter is optional, and all filters apply together. For example, "what did I buy last week" is actions ["checked"], person "me", and since and until; "who deleted the eggs?" is the list, item "eggs", and actions ["deleted", "expired"]. Results come in pages: for more, call again with the same filters and next_cursor.',
    scope: "lists:read",
    annotations: READ,
    input: z.object({
      list: listRef
        .optional()
        .describe(
          "Only this list: its list_id or name, also for a deleted list. Includes the moves out of it",
        ),
      item: itemRef
        .optional()
        .describe(
          "Only this item: its item_id or name, also for a deleted item. Needs list",
        ),
      person: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe(
          'Only the changes of this person: "me" (the user of this connection), or a name',
        ),
      actions: z
        .array(z.enum(HISTORY_ACTIONS))
        .min(1)
        .optional()
        .describe("Only these actions"),
      since: z.iso
        .datetime({ offset: true })
        .optional()
        .describe("Only changes at or after this time"),
      until: z.iso
        .datetime({ offset: true })
        .optional()
        .describe("Only changes before this time"),
      limit: z.int().min(1).max(200).default(50),
      cursor: z
        .string()
        .max(100)
        .optional()
        .describe("The next_cursor of the last result, for the next page"),
    }),
    output: z.object({
      entries: z.array(historyEntryOut),
      next_cursor: z
        .string()
        .nullable()
        .describe("For the next page, or null if there are no more"),
    }),
    run: (ctx, input) => {
      if (input.item !== undefined && input.list === undefined) {
        throw new ToolError("Give the list of the item too.");
      }
      const list =
        input.list === undefined
          ? undefined
          : resolveHistoryList(ctx, input.list);
      const rows = readHistory(
        {
          userId: ctx.userId,
          listId: list?.id,
          itemIds:
            list && input.item !== undefined
              ? resolveHistoryItems(ctx, list, input.item)
              : undefined,
          actorId:
            input.person === undefined
              ? undefined
              : resolvePerson(ctx, input.person),
          actions: input.actions,
          since:
            input.since === undefined ? undefined : Date.parse(input.since),
          until:
            input.until === undefined ? undefined : Date.parse(input.until),
          before:
            input.cursor === undefined ? undefined : fromCursor(input.cursor),
          limit: input.limit + 1,
        },
        ctx.db,
      );
      const page = rows.slice(0, input.limit);
      const names = new Map(readUsers(ctx.db).map((u) => [u.id, u.name]));
      return {
        entries: page.map((row) => toHistoryEntry(row, names)),
        next_cursor: rows.length > input.limit ? toCursor(page.at(-1)!) : null,
      };
    },
  }),

  defineTool({
    name: "create_list",
    title: "Create a list",
    description:
      "Make a new shopping list. Returns its list_id. Fails if a list with the same name exists. A private list is only for the user: the other people do not see it, and it sends no notifications. Use it for a surprise, such as gifts.",
    scope: "lists:write",
    // A host that supports MCP Apps shows the list (#206).
    view: true,
    annotations: write(false, false),
    input: z.object({
      name: listName,
      private: z
        .boolean()
        .default(false)
        .describe("True to make a private list. Default false (shared)"),
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({ private: privateOut }),
    run: (ctx, input) => {
      const { name } = input;
      const ids = idMaker(ctx, "create_list", input);
      const listId = ids("list");
      const same = readLiveListRecords(ctx.userId, ctx.db).find(
        (l) => nameKey(l.name) === nameKey(name),
      );
      if (same) {
        throw new ToolError(
          `A list named “${same.name}” exists (list_id ${same.id}). Use it, or pick another name.`,
        );
      }
      apply(
        ctx,
        ids,
        [
          {
            type: "createList",
            args: { listId, name, private: input.private },
          },
        ],
        true,
      );
      const list = readListById(listId, ctx.userId, ctx.db)!;
      return { list_id: listId, name: list.name, private: list.private };
    },
  }),

  defineTool({
    name: "rename_list",
    title: "Rename a list",
    description: "Change the name of a list.",
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef,
      name: listName,
      idempotency_key: idempotencyKey,
    }),
    output: listOut,
    run: (ctx, input) => {
      const { list: ref, name } = input;
      const list = resolveList(ctx, ref);
      apply(ctx, idMaker(ctx, "rename_list", input), [
        { type: "renameList", args: { listId: list.id, name } },
      ]);
      return {
        list_id: list.id,
        name: readListById(list.id, ctx.userId, ctx.db)!.name,
      };
    },
  }),

  defineTool({
    name: "set_list_private",
    title: "Make a list private or shared",
    description:
      "Make a list private (only the user sees it and its items, and it sends no notifications), or share it again. Only the person who made the list can. When a list becomes private, it goes away at once for the other people, also the items that they added: confirm with the user first. When it is shared again, the other people see it with all its items and its history, and get a notification.",
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef,
      private: z.boolean().describe("True for private, false for shared"),
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({ private: privateOut }),
    run: (ctx, input) => {
      const list = resolveList(ctx, input.list);
      apply(ctx, idMaker(ctx, "set_list_private", input), [
        {
          type: "setListPrivate",
          args: { listId: list.id, private: input.private },
        },
      ]);
      const after = readListById(list.id, ctx.userId, ctx.db)!;
      return { list_id: list.id, name: after.name, private: after.private };
    },
  }),

  defineTool({
    name: "delete_list",
    title: "Delete a list",
    description:
      "Delete a list and all its items, for everyone (only for the user, if the list is private). Confirm with the user first.",
    scope: "lists:write",
    // An undo card in a host that supports MCP Apps (#207).
    view: true,
    annotations: write(true, false),
    input: z.object({ list: listRef, idempotency_key: idempotencyKey }),
    output: listOut.extend({ deleted_items: z.int() }),
    run: (ctx, input) => {
      const { list: ref } = input;
      const list = resolveList(ctx, ref);
      const [result] = apply(
        ctx,
        idMaker(ctx, "delete_list", input),
        [{ type: "deleteList", args: { listId: list.id } }],
        true,
      );
      return {
        list_id: list.id,
        name: list.name,
        deleted_items: countOf(result),
      };
    },
  }),

  defineTool({
    name: "restore_list",
    title: "Restore a deleted list",
    description:
      "Bring back a deleted list with all its items, for everyone (only for the user, if the list is private): for example, to undo delete_list. A deleted list stays for 30 days, then it is gone. If a list on the lists now has the same name, rename that list first.",
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef.describe("The list_id, or the name of the deleted list"),
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({
      private: privateOut,
      items: z.int().describe("The number of items on the list now"),
      result: z
        .enum(["restored", "not_deleted"])
        .describe("not_deleted: the list was not deleted, nothing changed"),
    }),
    run: (ctx, input) => {
      const { list, live } = resolveDeletedList(ctx, input.list);
      const out = () => {
        const now = readListById(list.id, ctx.userId, ctx.db)!;
        return {
          list_id: now.id,
          name: now.name,
          private: now.private,
          items: readListItems(now.id, ctx.db).length,
        };
      };
      if (live) return { ...out(), result: "not_deleted" as const };
      // Names are references: two live lists with one name are a problem.
      const clash = readLiveListRecords(ctx.userId, ctx.db).find(
        (l) => nameKey(l.name) === nameKey(list.name),
      );
      if (clash) {
        throw new ToolError(
          `The list “${clash.name}” has the same name. Rename it with rename_list first, then restore this list (list_id ${list.id}).`,
        );
      }
      apply(
        ctx,
        idMaker(ctx, "restore_list", input),
        [{ type: "restoreList", args: { listId: list.id } }],
        true,
      );
      return { ...out(), result: "restored" as const };
    },
  }),

  defineTool({
    name: "ask_to_add",
    title: "Ask to add items",
    description: `Ask the other people to add what they need to one or more shared lists, for example before the user goes shopping. They get one notification for all the lists: "Sam would like you to add items to the “Costco” list." The notification goes out ${ASK_HOLD_MS / 1000} seconds after the last call, with the lists of all the calls in that time: until then, cancel_ask_to_add can cancel it. Private lists cannot be asked about. Each list can be asked about one time in ${ASK_COOLDOWN_MS / 60_000} minutes: a list asked about in that time is "already_asked", and sends nothing again.`,
    scope: "lists:write",
    annotations: write(false, false),
    input: z.object({
      lists: z
        .array(listRef)
        .min(1)
        .max(20)
        .describe("The lists to ask about, in one notification"),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      lists: z.array(
        listOut.extend({
          status: z
            .enum(["asked", "already_asked", "private"])
            .describe(
              "asked: the other people get the notification. already_asked: the user asked about this list in the last minutes, thus no new notification. private: a private list, not asked about",
            ),
        }),
      ),
    }),
    run: (ctx, input) => {
      const found = new Map<string, ListRecord>();
      for (const ref of input.lists) {
        const list = resolveList(ctx, ref);
        found.set(list.id, list);
      }
      const all = [...found.values()];
      const shared = all.filter((l) => !l.private);
      let asked = new Set<string>();
      if (shared.length > 0) {
        // Without a key, each call of the maker gives a new ID: keep one.
        const opId = idMaker(ctx, "ask_to_add", input)("op");
        apply(ctx, () => opId, [
          { type: "askToAdd", args: { listIds: shared.map((l) => l.id) } },
        ]);
        asked = new Set(readAskedLists(opId, ctx.db));
      }
      return {
        lists: all.map((l) => ({
          list_id: l.id,
          name: l.name,
          status: l.private
            ? ("private" as const)
            : asked.has(l.id)
              ? ("asked" as const)
              : ("already_asked" as const),
        })),
      };
    },
  }),

  defineTool({
    name: "cancel_ask_to_add",
    title: "Cancel a request to add items",
    description: `Cancel a request of ask_to_add that did not go out, for example when the user or you asked about the wrong list. The notification of ask_to_add goes out ${ASK_HOLD_MS / 1000} seconds after the last call; after that, it cannot be canceled. Give only the lists to cancel: the other lists of the request still go out. A canceled list can be asked about again at once.`,
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      lists: z
        .array(listRef)
        .min(1)
        .max(20)
        .describe("The lists of the request to cancel"),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      lists: z.array(
        listOut.extend({
          status: z
            .enum(["canceled", "already_sent", "not_asked"])
            .describe(
              `canceled: the request did not go out, and now it never goes out. already_sent: the other people got the notification; it cannot be canceled. not_asked: the user did not ask about this list in the last ${ASK_COOLDOWN_MS / 60_000} minutes`,
            ),
        }),
      ),
    }),
    run: (ctx, input) => {
      const found = new Map<string, ListRecord>();
      for (const ref of input.lists) {
        const list = resolveList(ctx, ref);
        found.set(list.id, list);
      }
      const all = [...found.values()];
      // Read before the op: the op deletes the pending rows. No await comes
      // between the read and the op, thus the notifier cannot send between
      // them.
      const since = new Date((ctx.now ?? Date.now)() - ASK_COOLDOWN_MS);
      const states = readAskStates(
        ctx.userId,
        all.map((l) => l.id),
        since,
        ctx.db,
      );
      const pending = all.filter((l) => states.get(l.id) === "pending");
      if (pending.length > 0) {
        apply(ctx, idMaker(ctx, "cancel_ask_to_add", input), [
          { type: "cancelAsk", args: { listIds: pending.map((l) => l.id) } },
        ]);
      }
      return {
        lists: all.map((l) => ({
          list_id: l.id,
          name: l.name,
          status:
            states.get(l.id) === "pending"
              ? ("canceled" as const)
              : states.get(l.id) === "sent"
                ? ("already_sent" as const)
                : ("not_asked" as const),
        })),
      };
    },
  }),

  defineTool({
    name: "add_items",
    title: "Add items",
    description:
      "Add items to a list. An item whose name is already on the list is not added again: if it was checked off, it is unchecked. Its quantity, notes, and url do not change; use update_item for that.",
    scope: "lists:write",
    // A host that supports MCP Apps shows the list (#206).
    view: true,
    annotations: write(false, false),
    input: z.object({
      list: listRef,
      items: z
        .array(
          z.object({
            name: itemName,
            quantity: quantity.optional().describe("Default 1"),
            notes: notes.optional(),
            url: url.optional(),
            section: sectionIn.optional(),
          }),
        )
        .min(1)
        .max(100),
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({
      items: z.array(
        z.object({
          item_id: z.string(),
          name: z.string(),
          result: z.enum(["added", "already_on_list"]),
        }),
      ),
    }),
    run: (ctx, input) => {
      const { list: ref, items } = input;
      const list = resolveList(ctx, ref);
      const ids = idMaker(ctx, "add_items", input);
      const catalog = loadCatalog(ctx.db);
      const picks = items.map((item) =>
        item.section === undefined ? null : sectionArg(catalog, item.section),
      );
      const specs = items.map((item, i) => ({
        type: "addItem" as const,
        args: {
          itemId: ids("item", i),
          listId: list.id,
          name: item.name,
          ...(item.quantity !== undefined && { quantity: item.quantity }),
          ...(item.notes !== undefined && { notes: item.notes }),
          ...(item.url !== undefined && { url: item.url }),
          ...(picks[i] !== null && { section: picks[i] }),
        },
      }));
      const results = apply(ctx, ids, specs);
      const byId = new Map(
        readListItems(list.id, ctx.db).map((i) => [i.id, i]),
      );
      return {
        list_id: list.id,
        name: list.name,
        items: results.map((r, i) => {
          const itemId = r.status === "merged" ? r.into : specs[i].args.itemId;
          return {
            item_id: itemId,
            name: byId.get(itemId)?.name ?? specs[i].args.name,
            result:
              r.status === "merged"
                ? ("already_on_list" as const)
                : ("added" as const),
          };
        }),
      };
    },
  }),

  defineTool({
    name: "update_item",
    title: "Update an item",
    description:
      "Change the name, the quantity, the notes, the url, or the store section of an item, or mark it out of stock or in stock. A change of the section only does not uncheck the item. A change to a checked item also unchecks it, because the person is going to buy it again. Marking an item out of stock also unchecks it.",
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef,
      item: itemRef,
      name: itemName.optional(),
      quantity: quantity.optional(),
      notes: notes.optional(),
      url: url.optional(),
      section: sectionIn.optional(),
      out_of_stock: z
        .boolean()
        .optional()
        .describe(
          "True if the store did not have the item, false when it is available again",
        ),
      idempotency_key: idempotencyKey,
    }),
    output: itemOut,
    run: (ctx, input) => {
      const {
        list: ref,
        item: itemArg,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- not a field
        idempotency_key,
        out_of_stock,
        section,
        ...fields
      } = input;
      const list = resolveList(ctx, ref);
      const [item] = resolveItems(ctx, list, [itemArg]);
      const set: Record<string, unknown> = Object.fromEntries(
        Object.entries(fields).filter(([, v]) => v !== undefined),
      );
      const catalog = loadCatalog(ctx.db);
      if (section !== undefined) set.section = sectionArg(catalog, section);
      const specs: OpSpec[] = [];
      if (Object.keys(set).length > 0) {
        specs.push({
          type: "updateItem",
          args: { itemId: item.id, fields: set },
        });
      }
      if (out_of_stock !== undefined) {
        specs.push({
          type: out_of_stock ? "markOutOfStock" : "markInStock",
          args: { itemId: item.id },
        });
      }
      if (specs.length === 0) {
        throw new ToolError(
          "Give a name, a quantity, notes, a url, a section, or out_of_stock to change.",
        );
      }
      apply(ctx, idMaker(ctx, "update_item", input), specs);
      return itemsAfter(ctx, list.id)(item);
    },
  }),

  ...(["check_items", "uncheck_items"] as const).map((name) =>
    defineTool({
      name,
      title: name === "check_items" ? "Check off items" : "Uncheck items",
      description:
        name === "check_items"
          ? "Check items off a list, as when they are in the cart. This also marks them in stock."
          : "Uncheck items, so they are to buy again.",
      scope: "lists:write",
      annotations: write(false, true),
      input: z.object({
        list: listRef,
        items: itemRefs,
        idempotency_key: idempotencyKey,
      }),
      output: listOut.extend({ items: z.array(itemOut) }),
      run: (ctx, input) => {
        const { list: ref, items: refs } = input;
        const list = resolveList(ctx, ref);
        const items = resolveItems(ctx, list, refs);
        apply(
          ctx,
          idMaker(ctx, name, input),
          items.map((i) => ({
            type:
              name === "check_items"
                ? ("check" as const)
                : ("uncheck" as const),
            args: { itemId: i.id },
          })),
        );
        return {
          list_id: list.id,
          name: list.name,
          items: items.map(itemsAfter(ctx, list.id)),
        };
      },
    }),
  ),

  defineTool({
    name: "delete_items",
    title: "Delete items",
    description:
      "Remove items from a list, for everyone. Confirm with the user first.",
    scope: "lists:write",
    // An undo card in a host that supports MCP Apps (#207).
    view: true,
    annotations: write(true, true),
    input: z.object({
      list: listRef,
      items: itemRefs,
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({
      deleted: z.array(z.object({ item_id: z.string(), name: z.string() })),
    }),
    run: (ctx, input) => {
      const { list: ref, items: refs } = input;
      const list = resolveList(ctx, ref);
      const items = resolveItems(ctx, list, refs);
      apply(
        ctx,
        idMaker(ctx, "delete_items", input),
        items.map((i) => ({
          type: "deleteItem" as const,
          args: { itemId: i.id },
        })),
        true,
      );
      return {
        list_id: list.id,
        name: list.name,
        deleted: items.map((i) => ({ item_id: i.id, name: i.name })),
      };
    },
  }),

  defineTool({
    name: "restore_items",
    title: "Restore deleted items",
    description:
      'Bring back deleted items of a list, for everyone (only for the user, on a private list): for example, to undo delete_items or clear_checked, or to get back an item that expired. A deleted item stays for 30 days, then it is gone: add it again with add_items. A restored item keeps its checked state, but an item that was checked off 29 days ago or more comes back unchecked: else it expires again. An item whose name is on the list now does not come back. Call get_history with the list and actions ["deleted", "expired"] to find the deleted items.',
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef,
      items: itemRefs.describe(
        "Item IDs or names of deleted items on that list. For a name, the item with the last delete comes back",
      ),
      idempotency_key: idempotencyKey,
    }),
    output: listOut.extend({
      items: z.array(
        itemOut.extend({
          result: z
            .enum(["restored", "already_on_list"])
            .describe(
              "already_on_list: an item with this name is on the list, thus nothing changed. The item is that item",
            ),
        }),
      ),
    }),
    run: (ctx, input) => {
      const { list: ref, items: refs } = input;
      const list = resolveList(ctx, ref);
      const live = readListItems(list.id, ctx.db);
      const deleted = readDeletedItems(list.id, ctx.db);
      const now = (ctx.now ?? Date.now)();
      /** The item for each name on the list after the restore. */
      const onList = new Map(live.map((i) => [nameKey(i.name), i]));
      const restore: ServerItemRecord[] = [];
      const results = new Map<
        string,
        { item: ServerItemRecord; result: "restored" | "already_on_list" }
      >();
      const missing: string[] = [];
      for (const itemRef of refs) {
        const id = UUID.test(itemRef) ? itemRef.toLowerCase() : undefined;
        const hit = id
          ? (live.find((i) => i.id === id) ?? deleted.find((i) => i.id === id))
          : (onList.get(nameKey(itemRef)) ??
            deleted.find((i) => nameKey(i.name) === nameKey(itemRef)));
        if (!hit) {
          missing.push(itemRef);
          continue;
        }
        if (results.has(hit.id)) continue;
        const there = onList.get(nameKey(hit.name));
        if (there) {
          // A restore of this call keeps its result.
          if (!results.has(there.id)) {
            results.set(there.id, { item: there, result: "already_on_list" });
          }
          continue;
        }
        onList.set(nameKey(hit.name), hit);
        restore.push(hit);
        results.set(hit.id, { item: hit, result: "restored" });
      }
      if (missing.length > 0) {
        throw new ToolError(
          `No deleted item on “${list.name}” matches ${quoteNames(missing)}. Nothing was changed. A deleted item stays for 30 days, then it is gone: add it again with add_items. Call get_history with the list to see its deleted items.`,
        );
      }
      apply(
        ctx,
        idMaker(ctx, "restore_items", input),
        restore.flatMap((i) => [
          { type: "restoreItem" as const, args: { itemId: i.id } },
          ...(expiresSoon(i, now)
            ? [{ type: "uncheck" as const, args: { itemId: i.id } }]
            : []),
        ]),
        ["restoreItem"],
      );
      const out = itemsAfter(ctx, list.id);
      return {
        list_id: list.id,
        name: list.name,
        items: [...results.values()].map(({ item, result }) => ({
          ...out(item),
          result,
        })),
      };
    },
  }),

  defineTool({
    name: "move_items",
    title: "Move items",
    description:
      "Move items from one list to another list. A move unchecks a checked item, and marks an out-of-stock item in stock. Both lists must be private, or both shared: to get an item across, use copy_items.",
    scope: "lists:write",
    annotations: write(false, true),
    input: z.object({
      list: listRef.describe(
        "The list that has the items now: list_id or name",
      ),
      items: itemRefs,
      to_list: listRef.describe("The list to move them to: list_id or name"),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      from_list_id: z.string(),
      to_list_id: z.string(),
      items: z.array(itemOut).describe("The items after the move"),
    }),
    run: (ctx, input) => {
      const { list: ref, items: refs, to_list } = input;
      const from = resolveList(ctx, ref);
      const items = resolveItems(ctx, from, refs);
      const to = resolveList(ctx, to_list);
      if (to.id !== from.id) {
        apply(
          ctx,
          idMaker(ctx, "move_items", input),
          items.map((i) => ({
            type: "moveItem" as const,
            args: { itemId: i.id, toListId: to.id },
          })),
          true,
        );
      }
      // A move unchecks the item: return the items as they are now.
      return {
        from_list_id: from.id,
        to_list_id: to.id,
        items: items.map(itemsAfter(ctx, to.id)),
      };
    },
  }),

  defineTool({
    name: "copy_items",
    title: "Copy items",
    description:
      "Copy items to another list. The copy has the same name, quantity, notes, and url, and the item stays on the first list. If the other list has an item with the same name: a checked one is unchecked, and gets the quantity, the notes, and the url of the copy when they are not the defaults; an unchecked one does not change. Copy works between private and shared lists. To move items, use move_items.",
    scope: "lists:write",
    annotations: write(false, false),
    input: z.object({
      list: listRef.describe("The list that has the items: list_id or name"),
      items: itemRefs,
      to_list: listRef.describe("The list to copy them to: list_id or name"),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      from_list_id: z.string(),
      to_list_id: z.string(),
      items: z.array(
        z.object({
          item_id: z.string().describe("The item on the first list"),
          name: z.string(),
          result: z
            .enum(["copied", "unchecked", "already_on_list"])
            .describe(
              "copied: a new item. unchecked: the other list had it checked. already_on_list: the other list had it unchecked, nothing changed",
            ),
          to_item_id: z.string().describe("The item on the other list"),
        }),
      ),
    }),
    run: (ctx, input) => {
      const { list: ref, items: refs, to_list } = input;
      const from = resolveList(ctx, ref);
      const sources = resolveItems(ctx, from, refs);
      const to = resolveList(ctx, to_list);
      if (to.id === from.id) {
        throw new ToolError(
          `The items are on “${from.name}” already. Give a different to_list.`,
        );
      }
      const ids = idMaker(ctx, "copy_items", input);
      // The target items, with the changes of this call: two items with
      // the same name give one copy.
      const target: ItemRecord[] = readListItems(to.id, ctx.db);
      const specs: OpSpec[] = [];
      const out: {
        item_id: string;
        name: string;
        result: "copied" | "unchecked" | "already_on_list";
        to_item_id: string;
        /** The index of the add in `specs`. */
        spec?: number;
      }[] = sources.map((source, i) => {
        const base = { item_id: source.id, name: source.name };
        const newId = ids("item", i);
        const plan = copyPlan(source, to.id, target, newId);
        specs.push(...plan.requests);
        if (plan.kind === "add") {
          target.push({
            ...source,
            id: newId,
            listId: to.id,
            checked: false,
            checkedAt: null,
            outOfStockAt: null,
            createdAt: Number.MAX_SAFE_INTEGER,
          });
          return {
            ...base,
            result: "copied" as const,
            to_item_id: newId,
            spec: specs.length - 1,
          };
        }
        if (plan.kind === "uncheck") {
          const match = target.find((t) => t.id === plan.itemId)!;
          match.checked = false;
          return {
            ...base,
            result: "unchecked" as const,
            to_item_id: match.id,
          };
        }
        return {
          ...base,
          result: "already_on_list" as const,
          to_item_id: plan.itemId,
        };
      });
      const results =
        specs.length > 0 ? apply(ctx, ids, specs, ["addItem", "uncheck"]) : [];
      return {
        from_list_id: from.id,
        to_list_id: to.id,
        items: out.map(({ spec, ...item }) => {
          // The server merged the add into an item with the same name.
          const r = spec === undefined ? undefined : results[spec];
          return r?.status === "merged"
            ? {
                ...item,
                result: "already_on_list" as const,
                to_item_id: r.into,
              }
            : item;
        }),
      };
    },
  }),

  defineTool({
    name: "clear_checked",
    title: "Delete checked items",
    description:
      "Delete all checked items from a list, for everyone. Confirm with the user first.",
    scope: "lists:write",
    // An undo card in a host that supports MCP Apps (#207).
    view: true,
    annotations: write(true, false),
    input: z.object({ list: listRef, idempotency_key: idempotencyKey }),
    output: listOut.extend({
      changed_items: z.int(),
      deleted: z
        .array(z.object({ item_id: z.string(), name: z.string() }))
        .describe(
          "The items that were deleted. restore_items brings them back",
        ),
    }),
    run: (ctx, input) => {
      const list = resolveList(ctx, input.list);
      // The same transaction as the op: these are the items that it deletes.
      const checked = readListItems(list.id, ctx.db).filter((i) => i.checked);
      const [result] = apply(ctx, idMaker(ctx, "clear_checked", input), [
        { type: "clearChecked", args: { listId: list.id } },
      ]);
      return {
        list_id: list.id,
        name: list.name,
        changed_items: countOf(result),
        deleted: checked.map((i) => ({ item_id: i.id, name: i.name })),
      };
    },
  }),

  ...(
    [
      {
        name: "uncheck_all",
        op: "uncheckAll",
        title: "Uncheck all items",
        description: "Uncheck all items of a list, to shop for them again.",
        destructive: false,
      },
      {
        name: "check_all",
        op: "checkAll",
        title: "Check off all items",
        description:
          "Check off all unchecked items of a list, as when they are all in the cart. This also marks them in stock.",
        destructive: false,
      },
    ] as const
  ).map((bulk) =>
    defineTool({
      name: bulk.name,
      title: bulk.title,
      description: bulk.description,
      scope: "lists:write",
      annotations: write(bulk.destructive, !bulk.destructive),
      input: z.object({ list: listRef, idempotency_key: idempotencyKey }),
      output: listOut.extend({ changed_items: z.int() }),
      run: (ctx, input) => {
        const list = resolveList(ctx, input.list);
        const [result] = apply(ctx, idMaker(ctx, bulk.name, input), [
          { type: bulk.op, args: { listId: list.id } },
        ]);
        return {
          list_id: list.id,
          name: list.name,
          changed_items: countOf(result),
        };
      },
    }),
  ),
  defineTool({
    name: "list_sections",
    title: "List the store sections",
    description:
      "The store sections, by label, for all lists and all people. Each section has a key, a label, hints (what it has), and the number of items in it now. The app uses the labels and the hints to sort the items. A key does not change when a section is renamed, thus its words can be old: go by the label and the hints.",
    scope: "lists:read",
    annotations: READ,
    input: z.object({
      include_deleted: z
        .boolean()
        .default(false)
        .describe(
          "True to also get the deleted sections, for restore_sections",
        ),
    }),
    output: z.object({
      sections: z.array(
        sectionOut.extend({
          items: z.int().describe("The live items in the section now"),
          deleted: z.boolean(),
        }),
      ),
    }),
    run: (ctx, { include_deleted }) => {
      const counts = readSectionItemCounts(ctx.userId, ctx.db);
      const rows = sortSections(
        readSectionRows(ctx.db).filter(
          (r) => include_deleted || r.deletedAt === null,
        ),
      );
      return {
        sections: rows.map((row) => ({
          ...toSectionOut(row),
          items: row.deletedAt === null ? (counts.get(row.key) ?? 0) : 0,
          deleted: row.deletedAt !== null,
        })),
      };
    },
  }),

  defineTool({
    name: "add_sections",
    title: "Add store sections",
    description:
      "Add store sections, for all lists. A section with the same label as a live section is not added again. The label of a deleted section brings it back, with the new hints. After the add, the app sorts again each item whose section it selected.",
    scope: "lists:write",
    adminOnly: true,
    annotations: write(false, false),
    input: z.object({
      sections: z
        .array(
          z.object({
            label: sectionLabel.describe(
              'The name of the section, such as "Baby"',
            ),
            hints: sectionHints
              .optional()
              .describe(
                'What the section has, such as "Diapers" and "Baby Food"',
              ),
          }),
        )
        .min(1)
        .max(SECTIONS_PER_CALL),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      sections: z.array(
        sectionOut.extend({
          result: z.enum(["added", "restored", "already_exists"]),
        }),
      ),
    }),
    run: (ctx, input) => {
      const rows = readSectionRows(ctx.db);
      const live = rows.filter((r) => r.deletedAt === null);
      const taken = new Set(live.map((r) => r.key));
      const labels = new Map<string, SectionValues>(
        live.map((r) => [labelKey(r.label), r]),
      );
      const specs: OpSpec[] = [];
      const out: z.output<typeof sectionOut>[] = [];
      const results: ("added" | "restored" | "already_exists")[] = [];
      for (const entry of input.sections) {
        const same = labels.get(labelKey(entry.label));
        if (same) {
          out.push(toSectionOut(same));
          results.push("already_exists");
          continue;
        }
        const key = newSectionKey(entry.label, taken);
        const hints = cleanHints(entry.hints ?? []);
        taken.add(key);
        const row = { key, label: entry.label, hints };
        labels.set(labelKey(entry.label), row);
        specs.push({ type: "addSection", args: row });
        out.push(toSectionOut(row));
        results.push(
          rows.some((r) => r.key === key && r.deletedAt !== null)
            ? "restored"
            : "added",
        );
      }
      if (specs.length > 0) {
        apply(ctx, idMaker(ctx, "add_sections", input), specs, true);
      }
      return {
        sections: out.map((section, i) => ({ ...section, result: results[i] })),
      };
    },
  }),

  defineTool({
    name: "update_sections",
    title: "Update store sections",
    description:
      "Rename store sections, or change their hints (what they have), for all lists. hints replaces all the hints; add_hints and remove_hints change only those hints. After a change, the app sorts again each item whose section it selected.",
    scope: "lists:write",
    adminOnly: true,
    annotations: write(false, true),
    input: z.object({
      sections: z
        .array(
          z.object({
            section: sectionRef,
            label: sectionLabel.optional().describe("A new label"),
            hints: hintList.optional().describe("All the new hints"),
            add_hints: hintList.optional().describe("Hints to add"),
            remove_hints: hintList
              .optional()
              .describe("Hints to remove (case-insensitive)"),
          }),
        )
        .min(1)
        .max(SECTIONS_PER_CALL),
      idempotency_key: idempotencyKey,
    }),
    output: z.object({ sections: z.array(sectionUpdateOut) }),
    run: (ctx, input) => {
      const live = readSectionRows(ctx.db).filter((r) => r.deletedAt === null);
      // The labels after each change of this call, for a rename check.
      const labels = new Map(live.map((r) => [r.key, r.label]));
      const specs: OpSpec[] = [];
      const out: z.output<typeof sectionUpdateOut>[] = [];
      for (const entry of input.sections) {
        const row = findSection(live, entry.section);
        if (!row) {
          out.push({
            section: entry.section,
            label: entry.section,
            hints: [],
            result: "not_found",
          });
          continue;
        }
        const current = {
          key: row.key,
          label: labels.get(row.key) ?? row.label,
          hints: row.hints,
        };
        const label = entry.label ?? current.label;
        const taken = [...labels].some(
          ([key, other]) =>
            key !== row.key && labelKey(other) === labelKey(label),
        );
        if (taken) {
          out.push({ ...toSectionOut(current), result: "label_taken" });
          continue;
        }
        const removed = new Set((entry.remove_hints ?? []).map(labelKey));
        const hints = cleanHints([
          ...(entry.hints ?? current.hints),
          ...(entry.add_hints ?? []),
        ]).filter((hint) => !removed.has(labelKey(hint)));
        if (hints.length > SECTION_HINTS_MAX) {
          out.push({ ...toSectionOut(current), result: "too_many_hints" });
          continue;
        }
        const fields: { label?: string; hints?: string[] } = {};
        if (label !== current.label) fields.label = label;
        if (
          hints.length !== current.hints.length ||
          hints.some((hint, i) => hint !== current.hints[i])
        ) {
          fields.hints = hints;
        }
        const after = { key: row.key, label, hints };
        if (Object.keys(fields).length === 0) {
          out.push({ ...toSectionOut(after), result: "unchanged" });
          continue;
        }
        labels.set(row.key, label);
        specs.push({ type: "updateSection", args: { key: row.key, fields } });
        out.push({ ...toSectionOut(after), result: "updated" });
      }
      if (specs.length > 0) {
        apply(ctx, idMaker(ctx, "update_sections", input), specs, true);
      }
      return { sections: out };
    },
  }),

  defineTool({
    name: "delete_sections",
    title: "Delete store sections",
    description:
      "Delete store sections, for all lists and all people. Each item in a deleted section goes back to the section that the app selects, also an item where a person selected that section. restore_sections brings a section back, but not the selections. Confirm with the user first.",
    scope: "lists:write",
    adminOnly: true,
    annotations: write(true, true),
    input: z.object({
      sections: sectionRefs,
      idempotency_key: idempotencyKey,
    }),
    output: z.object({
      deleted: z.array(
        sectionOut.extend({
          items: z
            .int()
            .describe(
              "The items that the app sorts again, on the lists that the user can see",
            ),
        }),
      ),
      not_found: z.array(z.string()),
    }),
    run: (ctx, input) => {
      const live = readSectionRows(ctx.db).filter((r) => r.deletedAt === null);
      const found = new Map<string, SectionRow>();
      const missing: string[] = [];
      for (const ref of input.sections) {
        const row = findSection(live, ref);
        if (row) found.set(row.key, row);
        else missing.push(ref);
      }
      const rows = [...found.values()];
      const results =
        rows.length > 0
          ? apply(
              ctx,
              idMaker(ctx, "delete_sections", input),
              rows.map((r) => ({
                type: "deleteSection" as const,
                args: { key: r.key },
              })),
              true,
            )
          : [];
      return {
        deleted: rows.map((row, i) => ({
          ...toSectionOut(row),
          items: countOf(results[i]),
        })),
        not_found: missing,
      };
    },
  }),

  defineTool({
    name: "restore_sections",
    title: "Restore deleted store sections",
    description:
      "Bring back deleted store sections, for all lists. The items of a section do not come back to it at once: the app sorts them again.",
    scope: "lists:write",
    adminOnly: true,
    annotations: write(false, true),
    input: z.object({
      sections: sectionRefs,
      idempotency_key: idempotencyKey,
    }),
    output: z.object({ sections: z.array(sectionRestoreOut) }),
    run: (ctx, input) => {
      const rows = readSectionRows(ctx.db);
      const live = rows.filter((r) => r.deletedAt === null);
      // For a label, the last delete first.
      const deleted = rows
        .filter((r) => r.deletedAt !== null)
        .sort((a, b) => b.deletedAt!.getTime() - a.deletedAt!.getTime());
      const labels = new Set(live.map((r) => labelKey(r.label)));
      const specs: OpSpec[] = [];
      const out: z.output<typeof sectionRestoreOut>[] = [];
      for (const ref of input.sections) {
        const row = findSection(deleted, ref);
        const alive = row ? undefined : findSection(live, ref);
        if (alive) {
          out.push({ ...toSectionOut(alive), result: "not_deleted" });
        } else if (!row) {
          out.push({
            section: ref,
            label: ref,
            hints: [],
            result: "not_found",
          });
        } else if (labels.has(labelKey(row.label))) {
          out.push({ ...toSectionOut(row), result: "label_taken" });
        } else {
          labels.add(labelKey(row.label));
          specs.push({ type: "restoreSection", args: { key: row.key } });
          out.push({ ...toSectionOut(row), result: "restored" });
        }
      }
      if (specs.length > 0) {
        apply(ctx, idMaker(ctx, "restore_sections", input), specs, true);
      }
      return { sections: out };
    },
  }),
];

/**
 * The write tools that the list view calls (#204): a tap, an edit, an add,
 * and the undo of a delete.
 */
const VIEW_WRITES = [
  "restore_list",
  "add_items",
  "update_item",
  "check_items",
  "uncheck_items",
  "restore_items",
] as const;

/**
 * The twin of a write tool for the list view (#222): the same schemas and
 * code, but the change is a change of the person, as in the app (`via`
 * "app"). It has no "using Claude" and no entry "for you": the person made
 * it. It is app-only, thus the host does not show it to the model.
 */
function viewTwin(tool: ToolDef): ToolDef {
  return {
    ...tool,
    // A twin does not open the view: the view called it.
    view: undefined,
    name: `view_${tool.name}`,
    description: `For the list view only: the same as ${tool.name}, for a change that the person made in the view.`,
    appOnly: true,
    run: (ctx, args) => tool.run({ ...ctx, via: "app" }, args),
  };
}

export const TOOLS = [
  ...MODEL_TOOLS,
  ...VIEW_WRITES.map((name) =>
    viewTwin((MODEL_TOOLS as readonly ToolDef[]).find((t) => t.name === name)!),
  ),
];
