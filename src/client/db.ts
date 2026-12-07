// The local database (IndexedDB, through Dexie). See "Sync design" in
// docs/PLAN.md.
//
// There are two layers:
//   - serverLists, serverItems, and serverSections: the rows as the last
//     pull gave them.
//   - lists, items, and sections: the view. It is the server rows with the
//     pending outbox ops applied on top. The UI reads only the view.
// After each sync, rebuildView() makes the view again from the two layers.
// Thus a rejected op goes away, and a merged row is dropped.
import { Dexie, type EntityTable } from "dexie";
import type { InboxResponse } from "@/shared/inbox";
import { nameKey } from "@/shared/names";
import type { Preferences } from "@/shared/preferences";
import type { Op } from "@/shared/ops";
import type { SectionRecord } from "@/shared/sections";
import type { ItemRecord, ListRecord, UserRecord } from "@/shared/sync";

/**
 * A row of the item view. It also has the name key of the item (#182): an
 * index query finds the items with a name on all lists, for the section of
 * a new name. Only the view has it, not the server layer.
 */
export interface LocalItemRecord extends ItemRecord {
  nameKey?: string;
}

/** The row with the name key of its name. */
export function withNameKey(row: ItemRecord): LocalItemRecord {
  return { ...row, nameKey: nameKey(row.name) };
}

export interface OutboxEntry {
  /** The order of the ops. Dexie sets it. */
  seq?: number;
  opId: string;
  op: Op;
  /** True after the engine stamped the op again for `clock_ahead`. */
  restamped?: boolean;
  /**
   * True after the server applied the op. The entry stays until a pull
   * brings the change, thus the view keeps it also when the pull fails. The
   * engine does not push it again.
   */
  acked?: boolean;
  /**
   * The user that the op was made for. A reset for a new user keeps the
   * entries of that user. An old entry has none: it belongs to the stored
   * user.
   */
  userId?: string;
}

/** Values in the meta table. */
export interface MetaValues {
  /** The node of the HLC clock and the clientId of each op. */
  clientId: string;
  /** The last HLC of this device. It keeps the clock monotonic. */
  hlc: string;
  /** The `since` of the next pull. */
  cursor: number;
  /** The `purgedSeq` of the last pull. The next pull sends it as `seen`. */
  purgedSeq: number;
  /** The signed-in user. Local ops use it for createdBy and updatedBy. */
  userId: string;
  /**
   * The server time minus the device time, in ms, from the last push or
   * pull. The local clock is `Date.now() + clockOffset`.
   */
  clockOffset: number;
  /**
   * A reset pull is in progress. It has the IDs of the rows that its pages
   * gave. After the last page, the server rows with no ID here go.
   */
  resetting: { lists: string[]; items: string[] };
  /** The `summaries` of the last pull: the server makes list summaries. */
  summaries: boolean;
  /**
   * True after one pull of all the rows, which gives each list its
   * summaryKey (#143).
   */
  summaryKeys: boolean;
  /** The `sectionsTag` of the last pull that sent the sections. */
  sectionsTag: string;
  /**
   * The server layer or the outbox changed, and the view is not built
   * again yet (#175). A page can stop between the two writes, for example
   * on a navigation. Then the next run builds the view.
   */
  viewStale: true;
  /** The last answer of GET /api/inbox (#214), for the bell offline. */
  inbox: InboxResponse;
  /** The preferences of the user from the last pull (#241), for offline. */
  preferences: Preferences;
}

export interface MetaEntry<K extends keyof MetaValues = keyof MetaValues> {
  key: K;
  value: MetaValues[K];
}

export class ClientDb extends Dexie {
  lists!: EntityTable<ListRecord, "id">;
  items!: EntityTable<LocalItemRecord, "id">;
  serverLists!: EntityTable<ListRecord, "id">;
  serverItems!: EntityTable<ItemRecord, "id">;
  users!: EntityTable<UserRecord, "id">;
  sections!: EntityTable<SectionRecord, "key">;
  serverSections!: EntityTable<SectionRecord, "key">;
  outbox!: EntityTable<OutboxEntry, "seq">;
  meta!: EntityTable<MetaEntry, "key">;

  constructor(name = "shopping-lists") {
    super(name);
    // Only the indexed fields are here. Change the version for a new index.
    this.version(1).stores({
      lists: "id",
      items: "id, listId",
      serverLists: "id",
      serverItems: "id",
      users: "id",
      outbox: "++seq, &opId",
      meta: "key",
    });
    // The store sections (the section editor).
    this.version(2).stores({ sections: "key", serverSections: "key" });
    // The name key of each item in the view (#182). The upgrade gives it to
    // the rows that are there.
    this.version(3)
      .stores({ items: "id, listId, nameKey" })
      .upgrade((tx) =>
        tx
          .table<LocalItemRecord, string>("items")
          .toCollection()
          .modify((item) => {
            if (typeof item.name === "string")
              item.nameKey = nameKey(item.name);
          }),
      );
  }
}

let db: ClientDb | undefined;

/** The database of this browser. Call it only in the browser. */
export function getClientDb(): ClientDb {
  db ??= new ClientDb();
  return db;
}

export async function getMeta<K extends keyof MetaValues>(
  db: ClientDb,
  key: K,
): Promise<MetaValues[K] | undefined> {
  const entry = await db.meta.get(key);
  return entry?.value as MetaValues[K] | undefined;
}

export function setMeta<K extends keyof MetaValues>(
  db: ClientDb,
  key: K,
  value: MetaValues[K],
) {
  return db.meta.put({ key, value } as MetaEntry);
}
