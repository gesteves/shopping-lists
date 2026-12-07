// The preferences of the user (#241). The server keeps them, thus they
// apply on all devices. Each pull gives them, and Dexie keeps the last ones
// for offline. A change needs the network.
import { useLiveQuery } from "dexie-react-hooks";
import type { Preferences, PreferencesResponse } from "@/shared/preferences";
import { getClientDb, getMeta, setMeta } from "./db";

/**
 * The preferences from the last pull. Undefined until the read ends, and
 * before the first pull from a server that sends them.
 */
export function usePreferences(): Preferences | undefined {
  return useLiveQuery(() => getMeta(getClientDb(), "preferences"), []);
}

/**
 * Save a change on the server, then keep the reply on this device. Throws
 * if the server does not save it, for example offline.
 */
export async function savePreferences(
  change: Partial<Preferences>,
): Promise<Preferences> {
  const res = await fetch("/api/preferences", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const next = (await res.json()) as PreferencesResponse;
  await setMeta(getClientDb(), "preferences", next);
  return next;
}
