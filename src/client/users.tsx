"use client";

// The users of the local view, for all the components (#183). One live
// query in the `(app)` layout: before, each list row and each item row ran
// its own query.
import { useLiveQuery } from "dexie-react-hooks";
import { createContext, useContext, type ReactNode } from "react";
import type { UserRecord } from "@/shared/sync";
import { getClientDb, getMeta } from "./db";
import { isAdminUser, otherUserNames } from "./queries";

interface Users {
  /** All users, by ID. */
  byId: Map<string, UserRecord>;
  /** The names of the other users, by name. */
  others: string[];
  /** True if the current user is an admin (#200). */
  admin: boolean;
}

const UsersContext = createContext<Users | undefined>(undefined);

/** Reads the users one time for all the components in it. */
export function UsersProvider({ children }: { children: ReactNode }) {
  const users = useLiveQuery(async () => {
    const db = getClientDb();
    const [me, rows] = await Promise.all([
      getMeta(db, "userId"),
      db.users.toArray(),
    ]);
    return {
      byId: new Map(rows.map((u) => [u.id, u])),
      others: otherUserNames(rows, me),
      admin: isAdminUser(rows, me),
    };
  }, []);
  return <UsersContext value={users}>{children}</UsersContext>;
}

/**
 * All users, by ID: the names and the avatars. Undefined until the first
 * read, and with no UsersProvider.
 */
export function useUsers(): Map<string, UserRecord> | undefined {
  return useContext(UsersContext)?.byId;
}

/** The names of the other users, by name. */
export function useOtherUserNames(): string[] | undefined {
  return useContext(UsersContext)?.others;
}

/**
 * True if the current user is an admin (#200), from the users of the last
 * pull. Undefined until the first read.
 */
export function useIsAdmin(): boolean | undefined {
  return useContext(UsersContext)?.admin;
}
