// The admins (#200). Only an admin can edit the store sections (#201).
// `scripts/admin.mjs` adds and removes them.
import "server-only";
import { eq } from "drizzle-orm";
import { getDb, type Reader } from "@/db/client";
import { admins } from "@/db/schema";

/**
 * True if the user is an admin. It reads the table at each call, thus a
 * change applies at once.
 */
export function isAdmin(userId: string, db: Reader = getDb()): boolean {
  return (
    db
      .select({ userId: admins.userId })
      .from(admins)
      .where(eq(admins.userId, userId))
      .get() !== undefined
  );
}
