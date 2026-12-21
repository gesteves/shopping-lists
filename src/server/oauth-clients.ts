// The limit of the OAuth clients that nobody approved. Anyone can register a
// client (DCR), thus without a limit the table can fill the disk. See
// "Authorization" in docs/PLAN.md.
//
// It deletes rows directly, not through applyOps: they are not list data.
import "server-only";
import { and, desc, eq, inArray, lt, notExists, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  oauthAccessTokens,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
} from "@/db/schema";
import { DAY_MS } from "@/shared/expiry";

/** Delete a client that nobody approved after this many days. */
export const UNUSED_CLIENT_DAYS = 7;
/** Keep at most this many clients that nobody approved, the newest first. */
export const MAX_UNUSED_CLIENTS = 500;

/**
 * Deletes the clients that nobody approved: the old ones, and the ones over
 * the maximum. A client with a grant or a token stays. Thus an app that a
 * user disconnected can connect again: its revoked refresh tokens stay.
 * Returns the number of deleted clients.
 */
export function pruneOAuthClients(
  db: Pick<Db, "select" | "delete">,
  now: Date = new Date(),
  max: number = MAX_UNUSED_CLIENTS,
): number {
  const none = (
    table:
      | typeof oauthConsents
      | typeof oauthRefreshTokens
      | typeof oauthAccessTokens,
  ) =>
    notExists(
      db
        .select({ one: sql`1` })
        .from(table)
        .where(eq(table.clientId, oauthClients.clientId)),
    );
  const unused = and(
    none(oauthConsents),
    none(oauthRefreshTokens),
    none(oauthAccessTokens),
  );
  const cutoff = new Date(now.getTime() - UNUSED_CLIENT_DAYS * DAY_MS);
  const over = db
    .select({ id: oauthClients.id })
    .from(oauthClients)
    .where(unused)
    .orderBy(desc(oauthClients.createdAt), desc(sql`rowid`))
    // SQLite needs a limit with an offset, and Drizzle drops -1.
    .limit(Number.MAX_SAFE_INTEGER)
    .offset(max);
  return db
    .delete(oauthClients)
    .where(
      and(
        unused,
        or(lt(oauthClients.createdAt, cutoff), inArray(oauthClients.id, over)),
      ),
    )
    .run().changes;
}
