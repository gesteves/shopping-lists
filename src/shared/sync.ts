// The sync wire format: the push request, the op results, and the pull
// response. The client (#7) and the server both use it. This file imports
// only zod and other shared files.
import { z } from "zod";
import { NODE_PATTERN } from "./hlc";
import { opSchema, type Agent, type Via } from "./ops";
import type { SectionRecord } from "./sections";
import type { Preferences } from "./preferences";

/** The most ops in one push. The client sends more in a new push. */
export const MAX_PUSH_OPS = 200;
/** The largest push body, in bytes. */
export const MAX_PUSH_BYTES = 1_000_000;
/** The default and the largest page of a pull, in rows. */
const PULL_LIMIT = 500;
const MAX_PULL_LIMIT = 1000;

/** POST /api/sync/push. Each op must have the `clientId` of the request. */
export const pushRequestSchema = z
  .strictObject({
    clientId: z.string().regex(NODE_PATTERN),
    ops: z.array(opSchema).min(1).max(MAX_PUSH_OPS),
  })
  .refine((body) => body.ops.every((op) => op.clientId === body.clientId), {
    message: "Each op must have the clientId of the push",
    path: ["ops"],
  });

export type RejectReason =
  | "list_not_found"
  | "list_deleted"
  | "list_exists"
  | "item_not_found"
  | "item_exists"
  /** The op HLC is too far after the server clock (MAX_DRIFT_MS). */
  | "clock_ahead"
  /** A different user sent an op with this opId first. */
  | "op_conflict"
  /** Only the creator of the list can change its privacy (#154). */
  | "not_owner"
  /** A move between a private list and a shared list (#154). */
  | "privacy_mismatch"
  /** No store section has the key. */
  | "section_not_found"
  /** A different section has the key, or (for a rename) the label. */
  | "section_exists"
  /** Only an admin can edit the store sections (#201). */
  | "not_admin";

/** The result of an op, as processed_ops keeps it. */
export type StoredResult =
  | {
      opId: string;
      status: "applied";
      changed: boolean;
      /**
       * clearChecked, uncheckAll, checkAll: the items that the op changed.
       * deleteList: the live items of the list. Only when `changed`.
       */
      count?: number;
    }
  /** addItem found an item with the same name. The client drops its row. */
  | { opId: string; status: "merged"; into: string; changed: boolean }
  | { opId: string; status: "rejected"; reason: RejectReason };

export type OpResult =
  | StoredResult
  /** The server applied this opId before. `original` is the first result. */
  | { opId: string; status: "duplicate"; original: StoredResult };

export interface PushResponse {
  /** One result for each op, in the same order. */
  results: OpResult[];
  /** The last seq of the push, or null if no row changed. */
  seq: number | null;
  /**
   * The server time in ms. The client keeps the offset to its own clock, and
   * uses it to stamp again an op with a `clock_ahead` rejection.
   */
  now: number;
}

/**
 * GET /api/sync/pull query: `since` is the cursor of the client. `seen` is
 * the last `purgedSeq` that the client got. A client that got it after its
 * last reset needs no new reset.
 */
export const pullQuerySchema = z.strictObject({
  since: z.coerce.number().int().min(0).default(0),
  seen: z.coerce.number().int().min(0).optional(),
  /**
   * The `sectionsTag` of the last pull. If it is the tag of the server, the
   * response has no sections. Older clients do not send it.
   */
  sections: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_LIMIT).default(PULL_LIMIT),
});

// Times are milliseconds since the epoch.

export interface ListRecord {
  id: string;
  name: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  updatedVia: Via;
  deletedAt: number | null;
  /** A one-line summary of the unchecked items, from Claude, or null. */
  summary: string | null;
  /**
   * The key of the items that `summary` tells about (summaryKeyOf in
   * src/shared/summary.ts), or null. If it is not the key of the unchecked
   * items now, the summary is old (#143). A row from an older server has
   * no value: read it as null.
   */
  summaryKey: string | null;
  /**
   * Only the creator sees the list (#154). A row from an older server has
   * no value: read it as false.
   */
  private: boolean;
  seq: number;
}

export interface ItemRecord {
  id: string;
  listId: string;
  name: string;
  quantity: number;
  notes: string;
  /**
   * An http or https URL, or an empty string (#140). A row that the client
   * got from an older server has no value: read it as empty.
   */
  url: string;
  checked: boolean;
  checkedAt: number | null;
  /**
   * When someone marked the item out of stock (#131), or null. A row that
   * the client got from an older server has no value: read it as null.
   */
  outOfStockAt: number | null;
  /**
   * The store section: a section key, "none", or null (not sorted yet). A
   * row from an older server has no value: read it as null.
   */
  section?: string | null;
  /**
   * False if a person selected the section. A row from an older server has
   * no value: read it as true.
   */
  sectionAuto?: boolean;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  updatedVia: Via;
  /**
   * The MCP client kind of the last change (#222), for "mcp". Null for
   * "app", for a change from before #222, and for a row from an older
   * server (no value).
   */
  updatedAgent?: Agent | null;
  deletedAt: number | null;
  seq: number;
}

export interface UserRecord {
  id: string;
  /** The display name, else the Google given name (#212). */
  name: string;
  image: string | null;
  /**
   * True if the user is an admin (#200). The pull sends the users each time,
   * thus a client gets a change at its next pull. A row from an older server
   * has no value: read it as false.
   */
  admin?: boolean;
}

export interface PullResponse {
  /**
   * True if the client must delete its lists and items (not its outbox)
   * before it applies this page. The server then sends all rows from seq 0.
   * This occurs after a purge of old tombstones, or when the server database
   * is older than the cursor (a restore from a backup).
   */
  reset: boolean;
  /** Rows with a seq after the cursor, tombstones included. */
  lists: ListRecord[];
  items: ItemRecord[];
  /** All users, for the names and avatars. */
  users: UserRecord[];
  /** The largest field clock in this page, or null. Give it to the HLC clock. */
  hlc: string | null;
  /** The `since` of the next pull. */
  cursor: number;
  /** True if there are more rows. Pull again now with the new cursor. */
  hasMore: boolean;
  /**
   * The largest seq that the server purged, or the seq of the last change
   * that made a list private (#154): each client then resets one time. The
   * client keeps it, and sends it as `seen` with each pull.
   */
  purgedSeq: number;
  /** The server time in ms. The client keeps the offset to its own clock. */
  now: number;
  /**
   * True if the server makes list summaries (it has ANTHROPIC_API_KEY,
   * #143). If not, the lists page never waits for one.
   */
  summaries: boolean;
  /**
   * All store sections, deleted sections too, or null if they did not
   * change since the `sections` of the query. An older server sends none.
   */
  sections?: SectionRecord[] | null;
  /** The tag of the sections of the server. Send it in the next pull. */
  sectionsTag?: string;
  /**
   * The preferences of the user who pulls (#241), in each page. An older
   * server sends none.
   */
  preferences?: Preferences;
}
