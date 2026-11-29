// Superseded views (#206). Claude shows a new view for each tool call, and
// does not remove the old ones. When two views show the same list (for
// example after create_list and then add_items), the older view steps
// back: it dims, takes no input, stops its polls, and sends no model
// context. See "instance supersession" in the MCP Apps docs of Claude.
//
// The views of one connector share an origin, thus a BroadcastChannel
// reaches all of them.

const CHANNEL = "shopping-lists-views";
const STORAGE_PREFIX = "shopping-lists:view:";

/** The age of a view. A larger key is a newer view. */
export interface ViewKey {
  key: number;
  /**
   * "cached": the first time that this browser saw the tool call (kept per
   * call ID, thus a reload keeps the order). "client": the load time of the
   * view, when the host gives no call ID (Claude iOS, in a reloaded chat).
   * Keys of two sources are not compared.
   */
  source: "cached" | "client";
  /** A random ID of the view: it breaks a tie. */
  id: string;
}

interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage, or null if the frame cannot use it. */
function storage(): KeyStore | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The key of this view, from the ID of its tool call (if any). */
export function viewKey(
  callId: unknown,
  now: number = Date.now(),
  store: KeyStore | null = storage(),
  id: string = crypto.randomUUID(),
): ViewKey {
  if ((typeof callId === "string" || typeof callId === "number") && store) {
    const name = `${STORAGE_PREFIX}${callId}`;
    try {
      const saved = Number(store.getItem(name));
      if (saved > 0) return { key: saved, source: "cached", id };
      store.setItem(name, String(now));
      return { key: now, source: "cached", id };
    } catch {
      // No storage: a client key.
    }
  }
  return { key: now, source: "client", id };
}

/**
 * True if `other` is newer than `me`, false if it is older, and null if
 * the two keys cannot be compared.
 */
export function isNewer(other: ViewKey, me: ViewKey): boolean | null {
  if (other.source !== me.source) return null;
  if (other.key !== me.key) return other.key > me.key;
  return other.id > me.id;
}

interface Hello extends ViewKey {
  type: "hello" | "here";
  listId: string;
}

/**
 * Tells the other views that this view shows `listId`, and calls
 * `onSuperseded` when a newer view of the same list appears. It returns the
 * function that stops it.
 */
export function watchSupersede(
  listId: string,
  me: ViewKey,
  onSuperseded: () => void,
): () => void {
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(CHANNEL);
  } catch {
    return () => {};
  }
  const send = (type: Hello["type"]) =>
    channel.postMessage({ type, listId, ...me } satisfies Hello);
  channel.onmessage = (event: MessageEvent<Hello>) => {
    const other = event.data;
    if (!other || other.listId !== listId || other.id === me.id) return;
    const newer = isNewer(other, me);
    if (newer) onSuperseded();
    // A newer view answers a new older view, thus the older view learns it.
    else if (newer === false && other.type === "hello") send("here");
  };
  send("hello");
  return () => channel.close();
}
