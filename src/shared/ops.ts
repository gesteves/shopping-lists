// The op format. The app (through sync), the MCP tools, and the server all
// write with these ops, and applyOps (#5) applies them.
//
// This file imports only zod and other shared files. The browser and the
// server both use it.
import { z } from "zod";
import { NODE_PATTERN, isHlc, parse } from "./hlc";
import { isBlankName } from "./names";
import { URL_MAX, isWebUrl } from "./url";
import {
  RESERVED_KEYS,
  SECTION_HINT_MAX,
  SECTION_HINTS_MAX,
  SECTION_KEY_MAX,
  SECTION_LABEL_MAX,
} from "./sections";

export const LIST_NAME_MAX = 100;
export const ITEM_NAME_MAX = 200;
export const NOTES_MAX = 2000;
export const QUANTITY_MAX = 999;
/** The most lists in one request to add items (#224). */
export const ASK_LISTS_MAX = 100;
/**
 * The cooldown of a request to add items, for each person and list (#224).
 * A new request for the list in this time sends nothing.
 */
export const ASK_COOLDOWN_MS = 10 * 60_000;
/**
 * A request to add items through MCP waits this long before the notifier
 * sends it (#228). In this time, `cancelAsk` can stop it: the person or the
 * model can ask about the wrong list, mostly in voice mode. A request from
 * the app goes out at once: the dialog is the confirmation.
 */
export const ASK_HOLD_MS = 60_000;

/** How a change got to the server. "mcp" is a change of an AI client (#216). */
export const VIA = ["app", "mcp"] as const;
export type Via = (typeof VIA)[number];

/**
 * The kind of MCP client that made a change (#222): "Sam added eggs using
 * Claude". "ai" is a client that the server cannot identify. A row from
 * the app, or from before #222, has none (null).
 */
export const AGENT = ["claude", "chatgpt", "ai"] as const;
export type Agent = (typeof AGENT)[number];

// The fields that have their own HLC clock. Each row keeps one clock for
// each field in its `clocks` JSON. "deleted" is the clock of `deleted_at`,
// "listId" is the clock of a move, and "outOfStock" is the clock of
// `out_of_stock_at` (#131). "url" is the link of the item (#140).
// "private" is the clock of `lists.private` (#154). "section" is the clock
// of a section that a person selected or set back to Auto: the classifier
// does not write it. A store section (the `sections` table) has a clock for
// its label, its hints, and its delete.
export const LIST_FIELDS = ["name", "deleted", "private"] as const;
export const ITEM_FIELDS = [
  "listId",
  "name",
  "quantity",
  "notes",
  "url",
  "checked",
  "deleted",
  "outOfStock",
  "section",
] as const;
export const SECTION_FIELDS = ["label", "hints", "deleted"] as const;
export type ListField = (typeof LIST_FIELDS)[number];
export type ItemField = (typeof ITEM_FIELDS)[number];
export type ListClocks = Partial<Record<ListField, string>>;
export type ItemClocks = Partial<Record<ItemField, string>>;
export type SectionField = (typeof SECTION_FIELDS)[number];
export type SectionClocks = Partial<Record<SectionField, string>>;

const id = z.uuid();
// The field schemas. The MCP tools (src/server/mcp/tools.ts) use them too.
/** A name must have a visible character (#184). */
const visible = (name: string) => !isBlankName(name);
const VISIBLE_ERROR = { message: "Give a name with a visible character" };
export const listName = z
  .string()
  .trim()
  .min(1)
  .max(LIST_NAME_MAX)
  .refine(visible, VISIBLE_ERROR);
export const itemName = z
  .string()
  .trim()
  .min(1)
  .max(ITEM_NAME_MAX)
  .refine(visible, VISIBLE_ERROR);
export const quantity = z.int().min(1).max(QUANTITY_MAX);
/** An empty string removes the notes. */
export const notes = z.string().trim().max(NOTES_MAX);
/**
 * The store section of an item: the key of a section, or SECTION_NONE.
 * Null is "Auto": the classifier selects it. Any key in the format is valid
 * here: a key of a deleted section counts as "not sorted", and an old op in
 * an outbox does not fail.
 */
export const SECTION_NONE = "none";
const SECTION_KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const section = z
  .string()
  .max(SECTION_KEY_MAX)
  .regex(SECTION_KEY)
  .nullable();
/** The key of a store section: not "none" or "auto". */
const sectionKeyField = z
  .string()
  .max(SECTION_KEY_MAX)
  .regex(SECTION_KEY)
  .refine((key) => !RESERVED_KEYS.has(key), { message: "A reserved key" });
export const sectionLabel = z
  .string()
  .trim()
  .min(1)
  .max(SECTION_LABEL_MAX)
  .refine(visible, VISIBLE_ERROR);
export const sectionHints = z
  .array(z.string().trim().min(1).max(SECTION_HINT_MAX))
  .max(SECTION_HINTS_MAX);

/** An http or https URL (#140). An empty string removes the link. */
export const url = z
  .string()
  .trim()
  .max(URL_MAX)
  .refine((v) => v === "" || isWebUrl(v), {
    message: "Give an http or https URL",
  });

const listArgs = z.strictObject({ listId: id });
const itemArgs = z.strictObject({ itemId: id });

// Each op type and the schema of its `args`. Keep this order: OP_TYPES and
// the union use it.
/** The lists of a request to add items, or of its cancel. */
const askArgs = z.strictObject({
  listIds: z
    .array(id)
    .min(1)
    .max(ASK_LISTS_MAX)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Give each list one time",
    }),
});

const ARGS = {
  // `private` (#154): only the creator sees the list. Older clients do not
  // send it.
  createList: z.strictObject({
    listId: id,
    name: listName,
    private: z.boolean().default(false),
  }),
  renameList: z.strictObject({ listId: id, name: listName }),
  deleteList: listArgs,
  restoreList: listArgs,
  addItem: z.strictObject({
    itemId: id,
    listId: id,
    name: itemName,
    quantity: quantity.default(1),
    notes: notes.default(""),
    url: url.default(""),
    // Not set or null: Auto. Older clients do not send it.
    section: section.optional(),
  }),
  updateItem: z.strictObject({
    itemId: id,
    fields: z
      .strictObject({ name: itemName, quantity, notes, url, section })
      .partial()
      .refine((f) => Object.keys(f).length > 0, {
        message: "Give at least one field",
      }),
  }),
  check: itemArgs,
  uncheck: itemArgs,
  deleteItem: itemArgs,
  restoreItem: itemArgs,
  moveItem: z.strictObject({ itemId: id, toListId: id }),
  // These three change the items of the list that the server has when it
  // applies the op. #5 and #67 set the rules.
  clearChecked: listArgs,
  uncheckAll: listArgs,
  checkAll: listArgs,
  // The item was not in the store (#131). A check, a check all, and a move
  // to another list also mark it in stock.
  markOutOfStock: itemArgs,
  markInStock: itemArgs,
  // Only the creator of the list can send it (#154).
  setListPrivate: z.strictObject({ listId: id, private: z.boolean() }),
  // Ask the other people to add items to these lists (#224). It changes no
  // list data: it writes one activity row for each list.
  askToAdd: askArgs,
  // Cancel the requests of the actor about these lists that did not go out
  // (#228). It writes no activity row.
  cancelAsk: askArgs,
  // The store sections. They are for all lists and both people. The
  // client makes the key (newSectionKey in src/shared/sections.ts).
  addSection: z.strictObject({
    key: sectionKeyField,
    label: sectionLabel,
    hints: sectionHints.default([]),
  }),
  updateSection: z.strictObject({
    key: sectionKeyField,
    fields: z
      .strictObject({ label: sectionLabel, hints: sectionHints })
      .partial()
      .refine((f) => Object.keys(f).length > 0, {
        message: "Give at least one field",
      }),
  }),
  // A delete also sets each item of the section back to Auto.
  deleteSection: z.strictObject({ key: sectionKeyField }),
  restoreSection: z.strictObject({ key: sectionKeyField }),
} as const;

export type OpType = keyof typeof ARGS;
/** The ops on the store sections. They write no activity row. */
export type SectionOpType =
  "addSection" | "updateSection" | "deleteSection" | "restoreSection";
/**
 * The ops that write activity rows: the ops on lists and items. A cancel of
 * a request to add items (#228) writes none.
 */
export type ListOpType = Exclude<OpType, SectionOpType | "cancelAsk">;
export const OP_TYPES = Object.keys(ARGS) as OpType[];

const envelope = {
  /** A UUID. The server applies each opId one time only. */
  opId: id,
  /** The node of `hlc`. A device UUID, or a fixed ID for server writes. */
  clientId: z.string().regex(NODE_PATTERN),
  /** A serialized HLC (src/shared/hlc.ts). */
  hlc: z.string().refine(isHlc, { message: "Not a valid HLC" }),
};

function opSchemaFor<T extends OpType>(type: T) {
  return z.strictObject({
    ...envelope,
    type: z.literal(type),
    args: ARGS[type] as (typeof ARGS)[T],
  });
}

/** One schema for each op type. */
export const opSchemas = {
  createList: opSchemaFor("createList"),
  renameList: opSchemaFor("renameList"),
  deleteList: opSchemaFor("deleteList"),
  restoreList: opSchemaFor("restoreList"),
  addItem: opSchemaFor("addItem"),
  updateItem: opSchemaFor("updateItem"),
  check: opSchemaFor("check"),
  uncheck: opSchemaFor("uncheck"),
  deleteItem: opSchemaFor("deleteItem"),
  restoreItem: opSchemaFor("restoreItem"),
  moveItem: opSchemaFor("moveItem"),
  clearChecked: opSchemaFor("clearChecked"),
  uncheckAll: opSchemaFor("uncheckAll"),
  checkAll: opSchemaFor("checkAll"),
  markOutOfStock: opSchemaFor("markOutOfStock"),
  markInStock: opSchemaFor("markInStock"),
  setListPrivate: opSchemaFor("setListPrivate"),
  askToAdd: opSchemaFor("askToAdd"),
  cancelAsk: opSchemaFor("cancelAsk"),
  addSection: opSchemaFor("addSection"),
  updateSection: opSchemaFor("updateSection"),
  deleteSection: opSchemaFor("deleteSection"),
  restoreSection: opSchemaFor("restoreSection"),
} satisfies { [T in OpType]: ReturnType<typeof opSchemaFor<T>> };

/**
 * Any op. The node of `hlc` must be the `clientId`, so that an op cannot use
 * the clock of a different device.
 */
export const opSchema = z
  .discriminatedUnion("type", Object.values(opSchemas) as OpSchemaTuple)
  // Zod runs this check also when a field check failed. Thus a bad HLC
  // passes here: the `hlc` check already gave an issue for it.
  .refine((op) => !isHlc(op.hlc) || parse(op.hlc).node === op.clientId, {
    message: "The HLC node must be the clientId",
    path: ["hlc"],
  });

type OpSchemaTuple = [
  (typeof opSchemas)[OpType],
  ...(typeof opSchemas)[OpType][],
];

/** An op after parse: trimmed strings and defaults set. */
export type Op = z.output<typeof opSchema>;
/** An op before parse, as a client makes it. */
export type OpInput = z.input<typeof opSchema>;
export type OpOf<T extends OpType> = Extract<Op, { type: T }>;
export type OpArgs<T extends OpType> = OpOf<T>["args"];
/** An op without its envelope (opId, clientId, and hlc): its type and args. */
export type OpRequest = {
  [T in OpType]: { type: T; args: Extract<OpInput, { type: T }>["args"] };
}[OpType];
