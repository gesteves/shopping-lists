// The preferences of a user (#241), for all their devices. They are
// settings of the user, not list data: thus they do not go through
// applyOps, as the display name and the list mutes.
import "server-only";
import { eq } from "drizzle-orm";
import { getDb, type Db, type Reader } from "@/db/client";
import { preferences, users } from "@/db/schema";
import { DEFAULT_PREFERENCES, type Preferences } from "@/shared/preferences";
import { bus } from "./bus";
import { bumpSeq } from "./ops";

/** The preferences of a user. No row gives the defaults. */
export function readPreferences(
  userId: string,
  db: Reader = getDb(),
): Preferences {
  const row = db
    .select({ emojiShower: preferences.emojiShower })
    .from(preferences)
    .where(eq(preferences.userId, userId))
    .get();
  return { ...DEFAULT_PREFERENCES, ...row };
}

/**
 * Change the preferences of a user, and give all of them. The write gets a
 * seq and a poke, thus the other devices of the user pull them at once. It
 * returns undefined for no user.
 */
export function setPreferences(
  userId: string,
  change: Partial<Preferences>,
  db: Db = getDb(),
): Preferences | undefined {
  const result = db.transaction((tx) => {
    const user = tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user) return undefined;
    const next = { ...readPreferences(userId, tx), ...change };
    tx.insert(preferences)
      .values({ userId, ...next, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: preferences.userId,
        set: { ...next, updatedAt: new Date() },
      })
      .run();
    return { next, seq: bumpSeq(tx) };
  });
  if (!result) return undefined;
  bus.emit("poke", { seq: result.seq });
  return result.next;
}
