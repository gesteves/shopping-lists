// The logic of the list view in Claude (MCP Apps, #204), with no React and
// no DOM. The shapes are the outputs of get_list and list_lists
// (src/server/mcp/tools.ts).
import { SECTION_NONE } from "@/shared/ops";
import { stepperMax } from "@/shared/quantity";

export interface ViewItem {
  item_id: string;
  name: string;
  quantity: number;
  notes: string;
  url: string;
  checked: boolean;
  out_of_stock: boolean;
  section: string | null;
  section_label: string | null;
}

export interface ViewList {
  list_id: string;
  name: string;
  private: boolean;
  /** Changes when the list changes (#204). The view polls list_version. */
  version?: string;
  items: ViewItem[];
}

export interface ViewListRow {
  list_id: string;
  name: string;
  private: boolean;
  items: number;
  unchecked: number;
  /** The line of the app under the list name (#204). */
  summary?: string;
}

/** What a delete took away, for its undo card (#207). */
export type Receipt =
  | {
      kind: "items";
      listId: string;
      listName: string;
      items: { item_id: string; name: string }[];
    }
  | { kind: "list"; listId: string; listName: string; itemCount: number };

export type ViewData =
  | { mode: "list"; list: ViewList }
  | { mode: "index"; lists: ViewListRow[] }
  | { mode: "receipt"; receipt: Receipt };

/**
 * The view for the structured output of get_list or list_lists, or null.
 * A list needs its `version`: the output of add_items also has `list_id`
 * and `items` (#206).
 */
export function viewData(out: unknown): ViewData | null {
  if (!out || typeof out !== "object") return null;
  const value = out as Record<string, unknown>;
  if (Array.isArray(value.lists)) {
    return { mode: "index", lists: value.lists as ViewListRow[] };
  }
  if (
    typeof value.list_id === "string" &&
    Array.isArray(value.items) &&
    typeof value.version === "string"
  ) {
    return { mode: "list", list: value as unknown as ViewList };
  }
  return null;
}

/** The tools that show an undo card (#207). */
const RECEIPT_TOOLS = new Set(["delete_items", "clear_checked", "delete_list"]);

/**
 * The undo card for the output of delete_items, clear_checked, or
 * delete_list, or null (#207). With no tool name, the shape tells:
 * `deleted` (items) or `deleted_items` (a list).
 */
export function receiptOf(
  tool: string | undefined,
  out: unknown,
): Receipt | null {
  if (tool !== undefined && !RECEIPT_TOOLS.has(tool)) return null;
  if (!out || typeof out !== "object") return null;
  const v = out as Record<string, unknown>;
  if (typeof v.list_id !== "string" || typeof v.name !== "string") return null;
  if (Array.isArray(v.deleted)) {
    return {
      kind: "items",
      listId: v.list_id,
      listName: v.name,
      items: v.deleted as { item_id: string; name: string }[],
    };
  }
  if (typeof v.deleted_items === "number") {
    return {
      kind: "list",
      listId: v.list_id,
      listName: v.name,
      itemCount: v.deleted_items,
    };
  }
  return null;
}

/** The tools whose result names a list that the view then loads (#206). */
const LOAD_TOOLS = new Set(["add_items", "create_list"]);

/** What the view does with the result of the tool that opened it. */
export type Route =
  { kind: "show"; data: ViewData } | { kind: "load"; listId: string };

/**
 * The route for a tool result (#206). The tool name comes from the host
 * (`hostContext.toolInfo`); with no name, the shape of the output tells.
 */
export function routeResult(
  tool: string | undefined,
  out: unknown,
): Route | null {
  const receipt = receiptOf(tool, out);
  if (receipt) return { kind: "show", data: { mode: "receipt", receipt } };
  if (tool !== undefined && RECEIPT_TOOLS.has(tool)) return null;
  const data = viewData(out);
  if (data && (!tool || !LOAD_TOOLS.has(tool))) return { kind: "show", data };
  if (!out || typeof out !== "object") return null;
  const listId = (out as Record<string, unknown>).list_id;
  if (typeof listId !== "string") return null;
  if (tool === undefined || LOAD_TOOLS.has(tool)) {
    return { kind: "load", listId };
  }
  return null;
}

export interface ItemGroup {
  /** The section label, or null for "Other". */
  label: string | null;
  items: ViewItem[];
}

/**
 * The unchecked items in groups, by section label, as in the app: "Other"
 * is last (no section yet, or "none"). Each group keeps the order of
 * `items`. With fewer than 2 groups, there is one group with no label.
 */
export function groupItems(items: readonly ViewItem[]): ItemGroup[] {
  const groups = new Map<string, ViewItem[]>();
  const other: ViewItem[] = [];
  for (const item of items) {
    const label =
      item.section && item.section !== SECTION_NONE ? item.section_label : null;
    if (!label) {
      other.push(item);
      continue;
    }
    const group = groups.get(label);
    if (group) group.push(item);
    else groups.set(label, [item]);
  }
  const result: ItemGroup[] = [...groups.keys()]
    .sort((a, b) => a.localeCompare(b, "en"))
    .map((label) => ({ label, items: groups.get(label)! }));
  if (other.length > 0) result.push({ label: null, items: other });
  if (result.length < 2) return [{ label: null, items: [...items] }];
  return result;
}

/**
 * The most unchecked items of an inline card (#204). The host caps the
 * height of an inline card and cuts what does not fit: full screen shows
 * all the items.
 */
export const INLINE_ITEMS = 8;

/**
 * The first `limit` items of the groups, in their order, and the number of
 * items that do not show. A group with no item left does not show.
 */
export function limitGroups(
  groups: readonly ItemGroup[],
  limit: number,
): { groups: ItemGroup[]; hidden: number } {
  let left = limit;
  let hidden = 0;
  const shown: ItemGroup[] = [];
  for (const group of groups) {
    const items = group.items.slice(0, Math.max(0, left));
    hidden += group.items.length - items.length;
    left -= items.length;
    if (items.length > 0) shown.push({ ...group, items });
  }
  return { groups: shown, hidden };
}

/** The unchecked and the checked items, each in the order of the list. */
export function splitChecked(items: readonly ViewItem[]): {
  open: ViewItem[];
  done: ViewItem[];
} {
  return {
    open: items.filter((i) => !i.checked),
    done: items.filter((i) => i.checked),
  };
}

/**
 * The next quantity of the stepper: 1 to INPUT_QUANTITY_MAX, or to the
 * start value if it is larger (as in the app, #184).
 */
export function stepQuantity(current: number, delta: number): number {
  return Math.min(stepperMax(current), Math.max(1, current + delta));
}

/** A tool call of the view. Each write has its own idempotency_key. */
export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

const key = () => crypto.randomUUID();

/** What a view can do. main.tsx makes them. */
export interface ViewActions {
  /**
   * Runs a tool and gives its structured output. A failure shows an error
   * and gives null.
   */
  call: (call: ToolCall) => Promise<unknown>;
  /** Adds a line to the model context: what the user did in the view. */
  tell: (line: string) => void;
  /** Runs a write, then loads the list again. False if it failed. */
  write: (call: ToolCall, context: string) => Promise<boolean>;
  openLink: (url: string) => void;
  /**
   * Shows a list. Inline, it asks Claude: a message in the chat (#204). In
   * full screen, it loads the list in this view (drill-in).
   */
  showList: (list: ViewListRow) => void;
  /**
   * Goes back to the index from a list that showList opened. Undefined if
   * the list did not come from the index of this view.
   */
  back?: () => void;
  /**
   * Asks the host for full screen. False if the host did not give it: the
   * view then shows all the items inline.
   */
  expand: () => Promise<boolean>;
  /** True in full screen or in the side panel: no item limit. */
  fullscreen: boolean;
}

/**
 * The tool calls of the view. A write calls the app-only twin of a tool
 * (#222): a tap is a change of the person, as in the app.
 */
export const calls = {
  listLists: (): ToolCall => ({ name: "list_lists", arguments: {} }),
  getList: (listId: string): ToolCall => ({
    name: "get_list",
    arguments: { list: listId },
  }),
  restoreItems: (listId: string, itemIds: string[]): ToolCall => ({
    name: "view_restore_items",
    arguments: { list: listId, items: itemIds, idempotency_key: key() },
  }),
  restoreList: (listId: string): ToolCall => ({
    name: "view_restore_list",
    arguments: { list: listId, idempotency_key: key() },
  }),
  listVersion: (listId: string): ToolCall => ({
    name: "list_version",
    arguments: { list: listId },
  }),
  setChecked: (listId: string, itemId: string, checked: boolean): ToolCall => ({
    name: checked ? "view_check_items" : "view_uncheck_items",
    arguments: { list: listId, items: [itemId], idempotency_key: key() },
  }),
  add: (listId: string, name: string): ToolCall => ({
    name: "view_add_items",
    arguments: { list: listId, items: [{ name }], idempotency_key: key() },
  }),
  update: (
    listId: string,
    itemId: string,
    fields: ItemEdit & { quantity?: number },
  ): ToolCall => ({
    name: "view_update_item",
    arguments: {
      list: listId,
      item: itemId,
      ...fields,
      idempotency_key: key(),
    },
  }),
};

export interface ItemEdit {
  name?: string;
  notes?: string;
  out_of_stock?: boolean;
}

/**
 * The fields of an edit that are different from the item, or null if
 * nothing changed. The name is trimmed; an empty name does not change it.
 */
export function editFields(
  item: ViewItem,
  draft: { name: string; notes: string; out_of_stock: boolean },
): ItemEdit | null {
  const fields: ItemEdit = {};
  const name = draft.name.trim();
  if (name && name !== item.name) fields.name = name;
  const notes = draft.notes.trim();
  if (notes !== item.notes) fields.notes = notes;
  if (draft.out_of_stock !== item.out_of_stock) {
    fields.out_of_stock = draft.out_of_stock;
  }
  return Object.keys(fields).length > 0 ? fields : null;
}

/** The host of a URL, for the link button, or "" if it is not a URL. */
export function urlHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
