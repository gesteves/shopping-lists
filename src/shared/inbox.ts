// The wire types of the inbox (#214): GET /api/inbox and
// POST /api/inbox/read.
import { z } from "zod";
import type { Agent } from "./ops";

export interface InboxEntry {
  id: number;
  actorId: string;
  /**
   * The MCP client of a change through MCP (#222), else null. A response
   * from an older server has no value: read it as null.
   */
  agent?: Agent | null;
  /**
   * True for a change of the reader through MCP (#222): "Claude added …
   * for you". The row shows the icon of the agent. A response from an
   * older server has no value: read it as false.
   */
  self?: boolean;
  /** The list name, or the app name for more than one list. */
  title: string;
  body: string;
  /** A path in the app: the list, or `/`. */
  url: string;
  /** Each list of the entry was muted. It does not count as unread. */
  muted: boolean;
  read: boolean;
  /** The server time of the entry, in ms. */
  createdAt: number;
}

export interface InboxResponse {
  /** The newest first. */
  entries: InboxEntry[];
  unread: number;
  hasMore: boolean;
}

export const inboxReadSchema = z.strictObject({
  lastId: z.number().int().positive(),
});
