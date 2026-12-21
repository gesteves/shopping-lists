// The notifier (#16): an interval in the server process. It groups the
// activity rows that were not sent by person, `via`, and MCP client, waits
// for a quiet time, then sends one push to each other person. Each reader
// also gets an inbox entry (#214), also with no device and for a muted list.
// A change through MCP also goes to the actor (#222): "Claude added eggs to
// the “Costco” list for you." A request to add items (#224) goes out at
// once, apart from the bursts, with a template and no list mutes. A request
// through MCP waits ASK_HOLD_MS first, thus a cancel can stop it (#228). See
// "Notifications" in docs/PLAN.md.
import "server-only";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { copy } from "@/copy";
import { getDb, type Db } from "@/db/client";
import { activity, inboxEntries, listMutes, lists, users } from "@/db/schema";
import { isAllowedEmail } from "@/lib/allowlist";
import { ASK_HOLD_MS } from "@/shared/ops";
import type { PushPayload } from "@/shared/push";
import { bus } from "../bus";
import { log, type Fields } from "../log";
import { readDisplayName } from "../profiles";
import { canPushTo, sendToUser } from "../push";
import { collapse } from "./collapse";
import { renderFallback, withSuffix } from "./templates";
import type { ActivityEvent } from "./types";
import { processSingleton } from "../singleton";

export interface NotifierOptions {
  db?: Db;
  now?: () => number;
  /** Wait this long after the last change of a person. */
  quietMs?: number;
  /** Send at most this long after the first change of a burst. */
  maxWaitMs?: number;
  /** Sends a push to the devices of a user. */
  send?: (userId: string, payload: PushPayload) => Promise<unknown>;
  /**
   * True if a push to the user can go out (VAPID keys and an enabled
   * device). If not, the notifier makes no text, thus no Claude call.
   */
  canPush?: (userId: string) => boolean;
  /**
   * The text for the events. #17 and #89 give a Claude summary. The default
   * is the fixed fallback.
   */
  summarize?: (
    events: ActivityEvent[],
    actorName: string,
    /** The end of the sentence (#232). Claude writes it (#246). */
    suffix?: string | null,
  ) => Promise<string>;
  /** `ALLOWED_EMAILS`. Only these users get pushes. */
  allowlist?: string;
}

/** A reader of a burst, and the text of their entry and push. */
interface Reader {
  id: string;
  /** The changes that the reader can see. */
  events: ActivityEvent[];
  /** The subject of the sentence: the actor, or the MCP client (#222). */
  who: string;
  /** The end of the sentence, or null. `withSuffix` adds it if missing. */
  suffix: string | null;
  /** True for the actor (#222). */
  self: boolean;
}

/** The most IDs in one `inArray` (SQLite limits the variables). */
const ID_CHUNK = 500;

export const TICK_MS = 10_000;
export const QUIET_MS = 60_000;
export const MAX_WAIT_MS = 3 * 60_000;

/** The title, the URL, and the tag for the events and their text. */
export function payloadFor(events: ActivityEvent[], body: string): PushPayload {
  const listIds = [...new Set(events.map((e) => e.listId))];
  const oneList = listIds.length === 1;
  const deleted = events.some(
    (e) => e.type === "deleteList" && e.listId === listIds[0],
  );
  return {
    title: oneList ? events.at(-1)!.snapshot.listName : copy.push.title,
    body,
    url: oneList && !deleted ? `/lists/${listIds[0]}` : "/",
    // One notification for each list: a new burst replaces the last one.
    tag: oneList ? listIds[0] : "activity",
  };
}

/**
 * The title, the URL, and the tag of a request to add items (#224). Its tag
 * is not the tag of the list: a later burst does not replace it.
 */
export function askPayload(events: ActivityEvent[], body: string): PushPayload {
  if (events.length === 1) {
    const { listId, snapshot } = events[0];
    return {
      title: snapshot.listName,
      body,
      url: `/lists/${listId}`,
      tag: `ask:${listId}`,
    };
  }
  return { title: copy.push.title, body, url: "/", tag: "ask" };
}

/** The push for the events that are left after collapse, or null. */
export async function buildPayload(
  events: ActivityEvent[],
  actorName: string,
  summarize: NonNullable<NotifierOptions["summarize"]>,
): Promise<PushPayload | null> {
  if (events.length === 0) return null;
  // Claude writes each body, also for one event (#89): it writes item names
  // in lowercase, as in a sentence. Without Claude, the fallback is a
  // template.
  return payloadFor(events, await summarize(events, actorName));
}

/**
 * The rows that the notifier did not send. With no ORDER BY, SQLite reads
 * them through activity_pending_idx, and not the sent rows.
 */
export function pendingActivity(db: Db) {
  return db.select().from(activity).where(isNull(activity.notifiedAt));
}

export class Notifier {
  readonly #db: Db;
  readonly #now: () => number;
  readonly #quietMs: number;
  readonly #maxWaitMs: number;
  readonly #send: NonNullable<NotifierOptions["send"]>;
  readonly #canPush: NonNullable<NotifierOptions["canPush"]>;
  readonly #summarize: NonNullable<NotifierOptions["summarize"]>;
  readonly #allowlist: () => string | undefined;
  #running = false;

  constructor(options: NotifierOptions = {}) {
    this.#db = options.db ?? getDb();
    this.#now = options.now ?? Date.now;
    this.#quietMs = options.quietMs ?? QUIET_MS;
    this.#maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;
    this.#send =
      options.send ?? ((userId, payload) => sendToUser(userId, payload));
    this.#canPush =
      options.canPush ?? ((userId) => canPushTo(userId, { db: this.#db }));
    this.#summarize =
      options.summarize ??
      (async (events, name) => renderFallback(events, name));
    const allowlist = options.allowlist;
    this.#allowlist = () => allowlist ?? process.env.ALLOWED_EMAILS;
  }

  /**
   * One pass: send each group that is ready. Not reentrant. It does not
   * throw: an error goes to the log, and the next tick tries again.
   */
  async tick(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      for (const group of this.#readyGroups()) await this.#flush(group);
    } catch (error) {
      log.error("notify", "tick failed", {}, error);
    } finally {
      this.#running = false;
    }
  }

  #readyGroups(): ActivityEvent[][] {
    // Sort in JS: with ORDER BY id, SQLite scans the whole table and not
    // activity_pending_idx (#118).
    const rows = pendingActivity(this.#db)
      .all()
      .sort((a, b) => a.id - b.id);
    const groups = new Map<string, ActivityEvent[]>();
    const asks = new Map<string, ActivityEvent[]>();
    for (const row of rows) {
      // A change of the server itself has notified_at set at insert, thus
      // it is not here. This check is for the types (#152).
      if (row.actorId === null || row.via === "system") continue;
      if (row.type === "expireItem") continue;
      // One group for each person, channel, and MCP client: each inbox
      // entry keeps its `via` and its agent (#222). A request to add items
      // from the app (#224) is one group for each op: the dialog groups its
      // lists. The requests through MCP in the hold are one group for each
      // person and MCP client (#228): many calls give one push.
      const ask = row.type === "askToAdd";
      const burstKey = `${row.actorId}:${row.via}:${row.agent ?? ""}`;
      const key =
        ask && row.via !== "mcp" ? (row.opId ?? `row:${row.id}`) : burstKey;
      const map = ask ? asks : groups;
      const group = map.get(key) ?? [];
      group.push({
        id: row.id,
        actorId: row.actorId,
        via: row.via,
        agent: row.agent,
        type: row.type,
        listId: row.listId,
        itemId: row.itemId,
        snapshot: row.snapshot,
        at: row.at.getTime(),
        ownerOnly: row.ownerOnly,
      });
      map.set(key, group);
    }
    const now = this.#now();
    // A request from the app has no quiet time. A request through MCP
    // waits for the hold after the last request of the group (#228): in
    // this time, the person can cancel each one.
    return [
      ...[...asks.values()].filter(
        (g) => g[0].via !== "mcp" || now - g.at(-1)!.at >= ASK_HOLD_MS,
      ),
      ...[...groups.values()].filter(
        (g) =>
          now - g.at(-1)!.at >= this.#quietMs ||
          now - g[0].at >= this.#maxWaitMs,
      ),
    ];
  }

  /**
   * Mark the rows as sent. A crash after this loses one push; it never
   * sends the same push two times. It gives the IDs that it marked: a row
   * that a cancel deleted after the read is not in them (#228).
   */
  #markNotified(ids: number[]): Set<number> {
    const at = new Date(this.#now());
    const marked = new Set<number>();
    this.#db.transaction((tx) => {
      for (let i = 0; i < ids.length; i += ID_CHUNK) {
        const rows = tx
          .update(activity)
          .set({ notifiedAt: at })
          .where(
            and(
              inArray(activity.id, ids.slice(i, i + ID_CHUNK)),
              isNull(activity.notifiedAt),
            ),
          )
          .returning({ id: activity.id })
          .all();
        for (const row of rows) marked.add(row.id);
      }
    });
    return marked;
  }

  /** The users in ALLOWED_EMAILS. A user who is not in it gets nothing. */
  #allowedUsers(): { id: string }[] {
    const allowlist = this.#allowlist();
    return this.#db
      .select({ id: users.id, email: users.email })
      .from(users)
      .all()
      .filter((user) => isAllowedEmail(user.email, allowlist))
      .map(({ id }) => ({ id }));
  }

  /** Write the inbox entry of a reader, and tell their open pages. */
  #saveEntry(
    userId: string,
    event: ActivityEvent,
    entry: PushPayload,
    listIds: string[],
    muted: boolean,
  ): void {
    this.#db
      .insert(inboxEntries)
      .values({
        userId,
        actorId: event.actorId,
        via: event.via,
        agent: event.agent,
        title: entry.title,
        body: entry.body,
        url: entry.url,
        listIds,
        muted,
        createdAt: new Date(this.#now()),
      })
      .run();
    bus.emit("inbox", { userId });
  }

  /** The events that are not on a private list of another person now. */
  #visible(events: ActivityEvent[], userId: string): ActivityEvent[] {
    const hidden = new Set(
      this.#db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            eq(lists.private, true),
            ne(lists.createdBy, userId),
            inArray(lists.id, [...new Set(events.map((e) => e.listId))]),
          ),
        )
        .all()
        .map((l) => l.id),
    );
    return events.filter((e) => !hidden.has(e.listId));
  }

  async #flush(group: ActivityEvent[]): Promise<void> {
    if (group[0].type === "askToAdd") return this.#flushAsk(group);
    const rows = group;
    const db = this.#db;
    const actorId = group[0].actorId;
    const ids = group.map((e) => e.id);
    // IDs and counts only: no names.
    const burst = {
      actor: actorId,
      via: group[0].via,
      agent: group[0].agent ?? undefined,
      events: rows.length,
      lists: new Set(rows.map((e) => e.listId)).size,
      ready:
        this.#now() - rows.at(-1)!.at >= this.#quietMs
          ? ("quiet" as const)
          : ("max" as const),
    };

    // Mark the rows first.
    this.#markNotified(ids);

    // A private list sends nothing to the other person (#154). The rows
    // of an app change on a private list have notified_at set at insert.
    // These are the rows from before the list became private, and the rows
    // of a change through MCP on a private list (#222: `ownerOnly`).
    const privateNow = new Map(
      db
        .select({ id: lists.id, createdBy: lists.createdBy })
        .from(lists)
        .where(
          and(
            eq(lists.private, true),
            inArray(lists.id, [...new Set(group.map((e) => e.listId))]),
          ),
        )
        .all()
        .map((l) => [l.id, l.createdBy]),
    );
    const shared = group.filter(
      (e) => !e.ownerOnly && !privateNow.has(e.listId),
    );
    // The actor gets each change through MCP (#222), also on their own
    // private list. Not a list that is private to another person now.
    const own =
      group[0].via === "mcp"
        ? group.filter((e) => (privateNow.get(e.listId) ?? actorId) === actorId)
        : [];
    if (shared.length === 0 && own.length === 0) {
      log.debug("notify", "skipped", { ...burst, reason: "private" });
      return;
    }

    // The display name, else the Google name (#212).
    const actorName = readDisplayName(actorId, db) ?? copy.people.someone;
    const agentName = copy.agents[group[0].agent ?? "ai"];
    const allowed = this.#allowedUsers();
    const readers: Reader[] = [
      ...(shared.length > 0
        ? allowed
            .filter((user) => user.id !== actorId)
            .map((user) => ({
              id: user.id,
              events: shared,
              who: actorName,
              // "Sam added eggs … using Claude." (#222)
              suffix:
                group[0].via === "mcp"
                  ? copy.push.suffix.using(agentName)
                  : null,
              self: false,
            }))
        : []),
      // "Claude added eggs … for you." (#222)
      ...(own.length > 0 && allowed.some((user) => user.id === actorId)
        ? [
            {
              id: actorId,
              events: own,
              who: agentName,
              suffix: copy.push.suffix.forYou,
              self: true,
            },
          ]
        : []),
    ];

    let sent = 0;
    for (const reader of readers) {
      try {
        if (await this.#deliver(reader, burst)) sent++;
      } catch (error) {
        log.error(
          "notify",
          "send failed",
          { ...burst, user: reader.id },
          error,
        );
      }
    }
    log.info("notify", "burst", {
      ...burst,
      recipients: readers.length,
      sent,
    });
  }

  /**
   * A request to add items (#224): the rows of one op, or the requests
   * through MCP of one hold (#228). Each other person gets one entry and one
   * push for all the lists, also for a muted list: it is a question to
   * them, not a change. A request through MCP also
   * goes to the actor, as a burst does (#222); the other people get no
   * "using Claude". The text is a template, with no Claude call.
   */
  async #flushAsk(rows: ActivityEvent[]): Promise<void> {
    const db = this.#db;
    const first = rows[0];
    const actorId = first.actorId;
    const fields = {
      actor: actorId,
      via: first.via,
      agent: first.agent ?? undefined,
    };
    // Only the rows that are still there: a cancel deletes them (#228).
    const marked = this.#markNotified(rows.map((e) => e.id));
    const group = rows.filter((e) => marked.has(e.id));
    if (group.length === 0) {
      log.debug("notify", "skipped", { ...fields, reason: "ask_cancelled" });
      return;
    }

    // Only the lists that are still shared and live.
    const live = new Set(
      db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            inArray(lists.id, [...new Set(group.map((e) => e.listId))]),
            eq(lists.private, false),
            isNull(lists.deletedAt),
          ),
        )
        .all()
        .map((l) => l.id),
    );
    // One list one time: two requests of one hold can name the same list.
    const seen = new Set<string>();
    const events = group.filter(
      (e) => live.has(e.listId) && !seen.has(e.listId) && seen.add(e.listId),
    );
    const allowed = this.#allowedUsers();
    const others = allowed.filter((user) => user.id !== actorId);
    if (events.length === 0 || others.length === 0) {
      log.debug("notify", "skipped", {
        ...fields,
        reason: events.length === 0 ? "private" : "no_reader",
      });
      return;
    }

    const listIds = events.map((e) => e.listId);
    const names = events.map((e) => e.snapshot.listName);
    const actorName = readDisplayName(actorId, db) ?? copy.people.someone;
    const agentName = copy.agents[first.agent ?? "ai"];
    const mcp = first.via === "mcp";
    // No "using Claude" here: the end does not fit a request (owner's
    // choice). The inbox row keeps the agent.
    const toReader = copy.push.ask.toReader(actorName, names);
    const readers = others.map((user) => ({ id: user.id, body: toReader }));
    if (mcp && allowed.some((user) => user.id === actorId)) {
      const otherNames = others.map(
        (user) => readDisplayName(user.id, db) ?? copy.people.someone,
      );
      readers.push({
        id: actorId,
        body: withSuffix(
          copy.push.ask.toActor(agentName, otherNames, names),
          copy.push.suffix.forYou,
        ),
      });
    }

    let sent = 0;
    for (const reader of readers) {
      try {
        const payload = askPayload(events, reader.body);
        this.#saveEntry(reader.id, first, payload, listIds, false);
        // No mute filter: the person gets the question.
        if (!this.#canPush(reader.id)) continue;
        await this.#send(reader.id, payload);
        sent++;
      } catch (error) {
        log.error(
          "notify",
          "send failed",
          { ...fields, user: reader.id },
          error,
        );
      }
    }
    log.info("notify", "ask", {
      ...fields,
      lists: events.length,
      recipients: readers.length,
      sent,
    });
  }

  /**
   * The inbox entry and the push of one reader. It gives true if a push
   * went out.
   */
  async #deliver(reader: Reader, burst: Fields): Promise<boolean> {
    const db = this.#db;
    const skip = (reason: string) => {
      log.debug("notify", "skipped", { ...burst, user: reader.id, reason });
      return false;
    };
    const text = async (evs: ActivityEvent[]) =>
      withSuffix(
        await this.#summarize(evs, reader.who, reader.suffix),
        reader.suffix,
      );

    // Claude can take some seconds, and a list can become private in that
    // time. Then write the text again, with no change of that list.
    let group = reader.events;
    let events: ActivityEvent[];
    let entry: PushPayload;
    for (;;) {
      events = collapse(group);
      // The changes cancel out (#180).
      if (events.length === 0) return skip("cancelled");
      entry = payloadFor(events, await text(events));
      const visible = this.#visible(group, reader.id);
      if (visible.length === group.length) break;
      if (visible.length === 0) return skip("private");
      group = visible;
    }

    const muted = new Set(
      db
        .select({ listId: listMutes.listId })
        .from(listMutes)
        .where(eq(listMutes.userId, reader.id))
        .all()
        .map((m) => m.listId),
    );
    const listIds = [...new Set(events.map((e) => e.listId))];
    const allMuted = listIds.every((id) => muted.has(id));

    // The inbox gets each change, also on a muted list and with no device.
    this.#saveEntry(reader.id, group[0], entry, listIds, allMuted);
    log.info("notify", "inbox", {
      user: reader.id,
      self: reader.self,
      muted: allMuted,
    });

    if (!this.#canPush(reader.id)) return skip("no_device");
    const unmuted = group.filter((e) => !muted.has(e.listId));
    let payload = entry;
    if (unmuted.length !== group.length) {
      // Some lists are muted: the push tells only the other changes.
      const pushEvents = collapse(unmuted);
      if (pushEvents.length === 0) {
        return skip(unmuted.length === 0 ? "muted" : "cancelled");
      }
      payload = payloadFor(pushEvents, await text(pushEvents));
      if (this.#visible(unmuted, reader.id).length !== unmuted.length) {
        return skip("private");
      }
    }
    await this.#send(reader.id, payload);
    return true;
  }
}

/**
 * Start the notifier in this process, one time. The server calls it at boot
 * (src/instrumentation-node.ts).
 */
export function startNotifier(options: NotifierOptions = {}): Notifier {
  return processSingleton("notifier", () => {
    const notifier = new Notifier(options);
    log.info("notify", "started");
    setInterval(() => void notifier.tick(), TICK_MS).unref();
    return notifier;
  });
}
