// The logic of the sync endpoints (#6). The route files in
// src/app/api/sync/ check the session, then call these functions.
import "server-only";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import {
  MAX_PUSH_BYTES,
  pullQuerySchema,
  pushRequestSchema,
  type PullResponse,
  type PushResponse,
} from "@/shared/sync";
import { readJson } from "./json";
import { elapsed, log } from "./log";
import { applyOps, type Actor, type ApplyOptions } from "./ops";
import { readPreferences } from "./preferences";
import { readChanges, readSeqState, readUsers } from "./queries";
import { readSectionRecords, sectionsTag } from "./sections/catalog";
import { summaryWorkerRunning } from "./summary/worker";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function badRequest(error: z.ZodError): Response {
  return json(
    {
      error: "invalid_request",
      issues: error.issues.slice(0, 20).map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    },
    400,
  );
}

/**
 * POST /api/sync/push. The body is `{ clientId, ops }`. It returns a
 * PushResponse. A bad body gets 400 and nothing is applied: the client checks
 * each op with the same schema before it puts the op in the outbox.
 */
export async function handlePush(
  request: Request,
  actor: Actor,
  options: ApplyOptions = {},
): Promise<Response> {
  const started = performance.now();
  const body = await readJson(request, pushRequestSchema, {
    maxBytes: MAX_PUSH_BYTES,
  });
  if (!body.ok) return body.response;

  const result: PushResponse = {
    ...applyOps(actor, "app", body.data.ops, options),
    now: (options.now ?? Date.now)(),
  };
  log.info("sync", "push", {
    user: actor.id,
    client: body.data.clientId,
    ...countResults(result.results),
    seq: result.seq,
    ms: elapsed(started),
  });
  return json(result);
}

/** The counts of a push, and the reject reasons as `reason:count` pairs. */
export function countResults(results: PushResponse["results"]) {
  const reasons = new Map<string, number>();
  let applied = 0;
  let duplicate = 0;
  for (const r of results) {
    if (r.status === "duplicate") duplicate++;
    else if (r.status === "rejected") {
      reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
    } else applied++;
  }
  const rejected = results.length - applied - duplicate;
  return {
    ops: results.length,
    applied,
    duplicate,
    rejected,
    reasons:
      rejected > 0
        ? [...reasons]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([reason, n]) => `${reason}:${n}`)
            .join(",")
        : undefined,
  };
}

/**
 * GET /api/sync/pull?since=<seq>&seen=<seq>&sections=<tag>&limit=<n>
 * (pullQuerySchema). It returns a PullResponse.
 *
 * If the cursor is before the last purge, or after the last seq (the server
 * database is older than the client), the response has `reset: true` and
 * starts again from seq 0. A client that sends `seen` at or after the last
 * purge got that purge in an earlier page: it gets no reset. Thus a reset
 * that needs more than one page completes.
 *
 * It sends only the rows that the user can see (#154). A list that becomes
 * private raises `purged_seq`, thus the other users reset and lose it.
 */
export function handlePull(
  request: Request,
  userId: string,
  options: { db?: Db; now?: () => number; summaries?: boolean } = {},
): Response {
  const db = options.db ?? getDb();
  const now = options.now ?? Date.now;
  const url = new URL(request.url);
  const parsed = pullQuerySchema.safeParse(
    Object.fromEntries(url.searchParams),
  );
  if (!parsed.success) {
    log.warn("request", "refused", {
      route: url.pathname,
      status: 400,
      reason: "invalid_request",
      issues: parsed.error.issues.length,
    });
    return badRequest(parsed.error);
  }
  const { since, seen, limit, sections: knownTag } = parsed.data;
  const started = performance.now();

  let resetCause: "ahead" | "purged" | undefined;
  // better-sqlite3 is synchronous, thus no write can come between the reads.
  // The transaction makes this explicit.
  const body = db.transaction((tx): PullResponse => {
    const state = readSeqState(tx);
    const purged =
      since > 0 &&
      since < state.purgedSeq &&
      (seen === undefined || seen < state.purgedSeq);
    // Two causes: the cursor is after the last seq (the server database
    // is older than the client, for example after a restore), or before
    // the last purge.
    resetCause = since > state.seq ? "ahead" : purged ? "purged" : undefined;
    const reset = resetCause !== undefined;
    const from = reset ? 0 : since;
    const changes = readChanges(from, limit, userId, tx);
    // About 30 small rows: send all of them when the tag changed.
    const sections = readSectionRecords(tx);
    const tag = sectionsTag(sections);
    return {
      reset,
      lists: changes.lists,
      items: changes.items,
      users: readUsers(tx),
      hlc: changes.hlc,
      // After the last page, the cursor is the last seq of the server.
      cursor: changes.hasMore
        ? (changes.lastSeq ?? from)
        : Math.max(changes.lastSeq ?? from, state.seq),
      hasMore: changes.hasMore,
      purgedSeq: state.purgedSeq,
      now: now(),
      summaries: options.summaries ?? summaryWorkerRunning(),
      sections: tag === knownTag ? null : sections,
      sectionsTag: tag,
      preferences: readPreferences(userId, tx),
    };
  });
  // A pull with no changes is routine: each poke and each focus makes one.
  const fields = {
    user: userId,
    since,
    cursor: body.cursor,
    lists: body.lists.length,
    items: body.items.length,
    sections: body.sections?.length,
    more: body.hasMore,
    reset: resetCause,
    ms: elapsed(started),
  };
  if (resetCause === "ahead") log.warn("sync", "pull", fields);
  else if (
    resetCause ||
    body.lists.length > 0 ||
    body.items.length > 0 ||
    body.sections
  ) {
    log.info("sync", "pull", fields);
  } else log.debug("sync", "pull", fields);
  return json(body);
}
