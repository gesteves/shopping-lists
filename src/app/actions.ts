"use server";

import { getDb } from "@/db/client";
import { getCurrentUser } from "@/lib/session";
import { revokeConnectedApp } from "@/server/connected-apps";

/** Disconnects an OAuth client of the signed-in user (#18). */
export async function disconnectApp(clientId: string): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user || typeof clientId !== "string") return false;
  return revokeConnectedApp(getDb(), user.id, clientId);
}
