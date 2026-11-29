// The display name (#212). The app shows it in place of the Google name.
// It is a setting of the user, not list data: thus it does not go through
// applyOps, as the list mutes.
import "server-only";
import { eq, sql } from "drizzle-orm";
import { getDb, type Db, type Reader } from "@/db/client";
import { profiles, users } from "@/db/schema";
import { cleanDisplayName } from "@/shared/profile";
import { bus } from "./bus";
import { bumpSeq } from "./ops";

/**
 * The name that the app shows: the display name, else the Google name. Use
 * it with `.leftJoin(profiles, eq(profiles.userId, users.id))`.
 */
export const displayName = sql<string>`coalesce(${profiles.displayName}, ${users.name})`;

/** The name that the app shows for a user, or undefined for no user. */
export function readDisplayName(
  userId: string,
  db: Reader = getDb(),
): string | undefined {
  return db
    .select({ name: displayName })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .get()?.name;
}

/**
 * Set the display name of a user, and give the name that the app now shows.
 * An empty name, or the Google name, deletes the row: the app then shows the
 * Google name, also after a change of it in Google. The write gets a seq and
 * a poke, thus the clients pull the new name at once. It returns undefined
 * for no user.
 */
export function setDisplayName(
  userId: string,
  value: string,
  db: Db = getDb(),
): { name: string; reset: boolean } | undefined {
  const result = db.transaction((tx) => {
    const user = tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) return undefined;
    const clean = cleanDisplayName(value);
    const reset = clean === "" || clean === user.name;
    if (reset) {
      tx.delete(profiles).where(eq(profiles.userId, userId)).run();
    } else {
      tx.insert(profiles)
        .values({ userId, displayName: clean, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: profiles.userId,
          set: { displayName: clean, updatedAt: new Date() },
        })
        .run();
    }
    return { name: reset ? user.name : clean, reset, seq: bumpSeq(tx) };
  });
  if (!result) return undefined;
  bus.emit("poke", { seq: result.seq });
  return { name: result.name, reset: result.reset };
}
