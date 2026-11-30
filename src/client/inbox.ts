// The inbox of the bell in the header (#214). A small external store, for
// useSyncExternalStore. It reads GET /api/inbox when the sync starts, at
// each (re)connection of the SSE stream, and at each `inbox` event. It
// keeps the last answer in Dexie `meta`, thus the bell shows the entries
// offline. A sign-out deletes it with the other meta values.
import { useSyncExternalStore } from "react";
import type { InboxEntry, InboxResponse } from "@/shared/inbox";
import { getClientDb, getMeta, setMeta } from "./db";

export interface InboxState extends InboxResponse {
  /** False until the cache or the server gives the entries. */
  loaded: boolean;
}

const EMPTY: InboxState = {
  entries: [],
  unread: 0,
  hasMore: false,
  loaded: false,
};

let state: InboxState = EMPTY;
const listeners = new Set<() => void>();

function set(next: InboxState) {
  state = next;
  for (const listener of listeners) listener();
}

export const inboxStore = {
  getSnapshot: (): InboxState => state,
  getServerSnapshot: (): InboxState => EMPTY,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** The inbox state. Before the first load: no entries, `loaded` false. */
export function useInbox(): InboxState {
  return useSyncExternalStore(
    inboxStore.subscribe,
    inboxStore.getSnapshot,
    inboxStore.getServerSnapshot,
  );
}

async function fetchInbox(before?: number): Promise<InboxResponse> {
  const query = before === undefined ? "" : `?before=${before}`;
  const res = await fetch(`/api/inbox${query}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** A newer request replaces an older one that is still open. */
let generation = 0;

/**
 * Read the first page again. On an error (for example, offline) the state
 * stays. It never throws.
 */
export async function refreshInbox(): Promise<void> {
  const mine = ++generation;
  try {
    const page = await fetchInbox();
    if (mine !== generation) return;
    set({ ...page, loaded: true });
    await setMeta(getClientDb(), "inbox", page).catch(() => undefined);
  } catch {
    // The next event, focus, or connection tries again.
  }
}

/** Add the next page of older entries. It never throws. */
export async function loadOlderInbox(): Promise<void> {
  const last = state.entries.at(-1);
  if (!last || !state.hasMore) return;
  const mine = generation;
  try {
    const page = await fetchInbox(last.id);
    if (mine !== generation) return;
    set({
      ...state,
      entries: [...state.entries, ...page.entries],
      hasMore: page.hasMore,
    });
  } catch {
    // The button stays: the user can try again.
  }
}

/**
 * Mark each entry as read, on all devices. The bell changes at once. The
 * entries keep their `read` value until the next refresh. If the request
 * fails, the next refresh gives the state of the server.
 */
export async function markInboxRead(): Promise<void> {
  const newest = state.entries[0];
  if (!newest || state.unread === 0) return;
  set({ ...state, unread: 0 });
  try {
    await fetch("/api/inbox/read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lastId: newest.id }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    // Offline: the bell changes back at the next refresh.
  }
}

/** Show the cached entries, then read the server. */
export function startInbox(): () => void {
  let stopped = false;
  void getMeta(getClientDb(), "inbox")
    .then((cached) => {
      if (!stopped && cached && !state.loaded) set({ ...cached, loaded: true });
    })
    .catch(() => undefined)
    .finally(() => {
      if (!stopped) void refreshInbox();
    });
  return () => {
    stopped = true;
    generation++;
  };
}

export type { InboxEntry };
