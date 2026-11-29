// The HLC clock of the server. applyOps gives it each op HLC, thus an op
// that the server makes (for example, from MCP in #19) sorts after them.
import "server-only";
import { sql } from "drizzle-orm";
import { getDb, type Reader } from "@/db/client";
import { HlcClock } from "@/shared/hlc";

/** The clientId and HLC node of the ops that the server makes. */
export const SERVER_NODE = "server";

const KEY = Symbol.for("shopping-lists.clock");
const store = globalThis as typeof globalThis & { [KEY]?: HlcClock };

export function getServerClock(): HlcClock {
  return (store[KEY] ??= new HlcClock(SERVER_NODE));
}

/**
 * The largest field clock of the lists, the items, and the sections, or
 * null. The serialized form sorts as compare(), thus MAX is correct.
 */
export function maxStoredClock(db: Reader): string | null {
  const row = db.get<{ max: string | null }>(sql`
    SELECT MAX(value) AS max FROM (
      SELECT j.value FROM lists, json_each(lists.clocks) AS j
        WHERE j.type = 'text'
      UNION ALL
      SELECT j.value FROM items, json_each(items.clocks) AS j
        WHERE j.type = 'text'
      UNION ALL
      SELECT j.value FROM sections, json_each(sections.clocks) AS j
        WHERE j.type = 'text'
    )`);
  return row?.max ?? null;
}

/**
 * Set the server clock from the database (#180). Call it at boot, after
 * the migrations. A stored clock can be up to MAX_DRIFT_MS ahead. Without
 * this, the clock started from zero after a restart, and a server write
 * (MCP) could lose the merge and change nothing. There is no drift limit
 * here: each stored clock passed the check when it was written.
 */
export function startServerClock(db: Reader = getDb()): HlcClock {
  const clock = getServerClock();
  const max = maxStoredClock(db);
  if (max) clock.receive(max, Number.POSITIVE_INFINITY);
  return clock;
}
