// The in-process event bus. applyOps sends a poke after each commit that
// changed rows. The SSE route (#11) sends the events to the clients.
import "server-only";
import { EventEmitter } from "node:events";
import type { PresenceSnapshot } from "@/shared/presence";
import { processSingleton } from "./singleton";

export interface BusEvents {
  /** Rows changed. `seq` is the last seq of the commit. */
  poke: [{ seq: number }];
  /** All present devices, after a change (#12). */
  presence: [PresenceSnapshot];
  /** Items with no section after a commit. The classifier sorts them. */
  unsorted: [{ itemIds: string[] }];
  /** The store sections changed. The classifier sorts the items again. */
  sections: [Record<string, never>];
  /** The inbox of the user changed: a new entry, or a read (#214). */
  inbox: [{ userId: string }];
}

/** One bus for the process (processSingleton). */
export const bus: EventEmitter<BusEvents> = processSingleton("bus", () =>
  new EventEmitter<BusEvents>().setMaxListeners(100),
);
