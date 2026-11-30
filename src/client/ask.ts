// The requests to add items (#224) that this device sent, for each list
// (localStorage). The dialog disables a list in the cooldown. This is a
// hint only: the server applies the cooldown, also for a request from a
// different device.
import { ASK_COOLDOWN_MS } from "@/shared/ops";

const STORAGE_KEY = "shopping-lists.asked";

/** The time of the last request of each list, in device time (ms). */
function read(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, at]) => typeof at === "number"),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

/** The IDs of the lists that this device asked about in the cooldown. */
export function recentlyAsked(now: number = Date.now()): Set<string> {
  return new Set(
    Object.entries(read())
      .filter(([, at]) => now - at < ASK_COOLDOWN_MS && at <= now)
      .map(([listId]) => listId),
  );
}

/** Save the time of a request for the lists. It drops the old entries. */
export function saveAsked(listIds: string[], now: number = Date.now()) {
  const kept = Object.entries(read()).filter(
    ([, at]) => now - at < ASK_COOLDOWN_MS,
  );
  const next = Object.fromEntries([
    ...kept,
    ...listIds.map((id) => [id, now] as const),
  ]);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode: no hint. The server still applies the cooldown.
  }
}

/** Delete the times (sign-out): they have the list IDs of the user. */
export function clearAsked() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // No storage: nothing to delete.
  }
}
