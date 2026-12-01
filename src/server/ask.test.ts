// A request to add items (#224): the op, the cooldown, and the notifier. The
// hold of a request through MCP, and its cancel (#228).
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import { activity, inboxEntries } from "@/db/schema";
import { HlcClock, serialize } from "@/shared/hlc";
import {
  ASK_COOLDOWN_MS,
  ASK_HOLD_MS,
  opSchema,
  type Agent,
  type OpInput,
} from "@/shared/ops";
import type { PushPayload } from "@/shared/push";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { captureLogs } from "@/test/logs";
import { readHistory } from "./history";
import { Notifier, QUIET_MS } from "./notify/worker";
import { ASK_LATE_MS, applyOps } from "./ops";
import { setListMuted } from "./push";

const ALLOWED = `${SAM.email},${ALEX.email}`;
const COSTCO = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
const GIFTS = "33333333-3333-4333-8333-333333333333";
const GONE = "44444444-4444-4444-8444-444444444444";
const NODE = "6f6f6f6f-0000-4000-8000-000000000000";

let db: Db;
let now: number;
let sent: { userId: string; payload: PushPayload }[];
let counter = 0;

beforeEach(() => {
  db = createTestDb();
  now = 1_764_000_000_000;
  sent = [];
});
afterEach(() => db.$client.close());

/** Apply an op by `actor`. Its op time is `opAt`, the server time `now`. */
function act(
  actor: { id: string },
  request: Omit<OpInput, "opId" | "clientId" | "hlc">,
  options: { via?: "app" | "mcp"; agent?: Agent; opAt?: number } = {},
) {
  counter++;
  const op = opSchema.parse({
    opId: crypto.randomUUID(),
    clientId: NODE,
    hlc: serialize({
      wall: options.opAt ?? now,
      counter: counter % 1000,
      node: NODE,
    }),
    ...request,
  });
  return applyOps(actor, options.via ?? "app", [op], {
    db,
    clock: new HlcClock("server", undefined, () => now),
    now: () => now,
    agent: options.agent,
  }).results[0];
}

function ask(
  listIds: string[],
  actor: { id: string } = SAM,
  options: Parameters<typeof act>[2] = {},
) {
  return act(actor, { type: "askToAdd", args: { listIds } }, options);
}

/** Costco and Target are shared; Gifts is private to Sam; Gone is deleted. */
function seedLists() {
  const create = (listId: string, name: string, isPrivate = false) =>
    act(SAM, {
      type: "createList",
      args: { listId, name, private: isPrivate },
    });
  create(COSTCO, "Costco");
  create(TARGET, "Target");
  create(GIFTS, "Gifts", true);
  create(GONE, "Old list");
  act(SAM, { type: "deleteList", args: { listId: GONE } });
  // Those are sent and done.
  db.update(activity)
    .set({ notifiedAt: new Date(now) })
    .run();
}

function cancel(listIds: string[], actor: { id: string } = SAM) {
  return act(actor, { type: "cancelAsk", args: { listIds } });
}

function askRows() {
  return db
    .select()
    .from(activity)
    .where(eq(activity.type, "askToAdd"))
    .orderBy(activity.id)
    .all();
}

function notifier() {
  return new Notifier({
    db,
    now: () => now,
    allowlist: ALLOWED,
    send: async (userId, payload) => {
      sent.push({ userId, payload });
    },
    canPush: () => true,
  });
}

function inbox(userId: string) {
  return db
    .select()
    .from(inboxEntries)
    .where(eq(inboxEntries.userId, userId))
    .orderBy(inboxEntries.id)
    .all();
}

describe("askToAdd op", () => {
  it("writes one activity row for each list, and changes no list data", () => {
    seedLists();
    const result = ask([COSTCO, TARGET]);
    expect(result).toMatchObject({
      status: "applied",
      changed: true,
      count: 2,
    });
    expect(askRows().map((r) => [r.listId, r.snapshot.listName])).toEqual([
      [COSTCO, "Costco"],
      [TARGET, "Target"],
    ]);
    expect(askRows().every((r) => r.notifiedAt === null)).toBe(true);
  });

  it("skips private, deleted, and unknown lists", () => {
    seedLists();
    const unknown = "55555555-5555-4555-8555-555555555555";
    expect(ask([GIFTS, GONE, unknown, TARGET])).toMatchObject({
      changed: true,
      count: 1,
    });
    expect(askRows().map((r) => r.listId)).toEqual([TARGET]);
    expect(ask([GIFTS, GONE, unknown])).toMatchObject({
      status: "applied",
      changed: false,
      count: 0,
    });
  });

  it("skips a list in the cooldown, for each list and each person", () => {
    seedLists();
    ask([COSTCO]);
    now += ASK_COOLDOWN_MS - 1;
    // Costco is in the cooldown; Target is not.
    expect(ask([COSTCO, TARGET])).toMatchObject({ count: 1 });
    // The cooldown is for each person.
    expect(ask([COSTCO], ALEX)).toMatchObject({ count: 1 });
    now += 1;
    expect(ask([COSTCO])).toMatchObject({ count: 1 });
    expect(askRows().map((r) => [r.actorId, r.listId])).toEqual([
      [SAM.id, COSTCO],
      [SAM.id, TARGET],
      [ALEX.id, COSTCO],
      [SAM.id, COSTCO],
    ]);
  });

  it("keeps a late request in the history, with no push", () => {
    seedLists();
    ask([COSTCO], SAM, { opAt: now - ASK_LATE_MS - 1 });
    ask([TARGET], SAM, { opAt: now - ASK_LATE_MS });
    const [late, onTime] = askRows();
    expect(late.notifiedAt).not.toBeNull();
    expect(onTime.notifiedAt).toBeNull();
  });

  it("is in the history as asked_to_add", () => {
    seedLists();
    ask([COSTCO]);
    const rows = readHistory(
      { userId: ALEX.id, actions: ["asked_to_add"], limit: 10 },
      db,
    );
    expect(rows.map((r) => [r.type, r.listId])).toEqual([["askToAdd", COSTCO]]);
  });
});

describe("askToAdd notifications", () => {
  it("sends one push at once for all the lists of one op", async () => {
    seedLists();
    ask([COSTCO, TARGET]);
    await notifier().tick();
    expect(sent).toEqual([
      {
        userId: ALEX.id,
        payload: {
          title: "Shopping Lists",
          body: "Sam would like you to add items to the “Costco” and “Target” lists.",
          url: "/",
          tag: "ask",
        },
      },
    ]);
    expect(inbox(ALEX.id)).toMatchObject([
      {
        actorId: SAM.id,
        body: "Sam would like you to add items to the “Costco” and “Target” lists.",
        listIds: [COSTCO, TARGET],
        muted: false,
      },
    ]);
    // The actor of an app request gets nothing.
    expect(inbox(SAM.id)).toEqual([]);
  });

  it("opens the list for one list, with a tag of its own", async () => {
    seedLists();
    ask([COSTCO]);
    await notifier().tick();
    expect(sent.map((s) => s.payload)).toEqual([
      {
        title: "Costco",
        body: "Sam would like you to add items to the “Costco” list.",
        url: `/lists/${COSTCO}`,
        tag: `ask:${COSTCO}`,
      },
    ]);
  });

  it("gives each op its own push, apart from the burst of the person", async () => {
    seedLists();
    act(SAM, {
      type: "addItem",
      args: { itemId: crypto.randomUUID(), listId: COSTCO, name: "Milk" },
    });
    ask([COSTCO]);
    ask([TARGET]);
    const n = notifier();
    await n.tick();
    expect(sent.map((s) => s.payload.tag)).toEqual([
      `ask:${COSTCO}`,
      `ask:${TARGET}`,
    ]);
    // The add still waits for its quiet time.
    now += QUIET_MS;
    await n.tick();
    expect(sent.map((s) => s.payload.body).at(-1)).toBe(
      "Sam added “Milk” to the “Costco” list.",
    );
    expect(sent).toHaveLength(3);
  });

  it("sends to a person who muted the list", async () => {
    seedLists();
    setListMuted(ALEX.id, COSTCO, true, db);
    ask([COSTCO]);
    await notifier().tick();
    expect(sent.map((s) => s.userId)).toEqual([ALEX.id]);
    expect(inbox(ALEX.id)[0].muted).toBe(false);
  });

  it("names the MCP client only for the actor", async () => {
    seedLists();
    ask([COSTCO], SAM, { via: "mcp", agent: "claude" });
    now += ASK_HOLD_MS;
    await notifier().tick();
    expect(sent).toEqual([
      {
        userId: ALEX.id,
        payload: expect.objectContaining({
          body: "Sam would like you to add items to the “Costco” list.",
        }),
      },
      {
        userId: SAM.id,
        payload: expect.objectContaining({
          body: "Claude asked Alex to add items to the “Costco” list for you.",
          url: `/lists/${COSTCO}`,
        }),
      },
    ]);
    expect(inbox(SAM.id)).toMatchObject([{ actorId: SAM.id, via: "mcp" }]);
  });

  it("drops a list that became private before the tick", async () => {
    seedLists();
    ask([COSTCO, TARGET]);
    act(SAM, {
      type: "setListPrivate",
      args: { listId: COSTCO, private: true },
    });
    await notifier().tick();
    expect(sent.map((s) => s.payload.body)).toEqual([
      "Sam would like you to add items to the “Target” list.",
    ]);
  });

  it("sends nothing when no list is shared anymore", async () => {
    seedLists();
    ask([COSTCO]);
    act(SAM, { type: "deleteList", args: { listId: COSTCO } });
    // The delete is a burst of its own; it is not sent yet.
    await notifier().tick();
    expect(sent).toEqual([]);
    expect(inbox(ALEX.id)).toEqual([]);
  });

  it("logs IDs and counts only", async () => {
    const logs = captureLogs();
    seedLists();
    ask([COSTCO, TARGET]);
    await notifier().tick();
    expect(logs.find("info [notify] ask")).toEqual([
      `info [notify] ask actor=${SAM.id} via=app lists=2 recipients=1 sent=1`,
    ]);
  });
});

describe("cancelAsk (#228)", () => {
  it("holds a request through MCP, and sends a request from the app at once", async () => {
    seedLists();
    ask([COSTCO], SAM, { via: "mcp", agent: "claude" });
    ask([TARGET]);
    const n = notifier();
    await n.tick();
    expect(sent.map((s) => s.payload.tag)).toEqual([`ask:${TARGET}`]);
    now += ASK_HOLD_MS - 1;
    await n.tick();
    expect(sent).toHaveLength(1);
    now += 1;
    await n.tick();
    expect(sent.map((s) => [s.userId, s.payload.tag])).toEqual([
      [ALEX.id, `ask:${TARGET}`],
      [ALEX.id, `ask:${COSTCO}`],
      [SAM.id, `ask:${COSTCO}`],
    ]);
  });

  it("deletes the rows that did not go out, and sends the other lists", async () => {
    seedLists();
    ask([COSTCO, TARGET], SAM, { via: "mcp", agent: "claude" });
    expect(cancel([COSTCO, GIFTS])).toMatchObject({
      status: "applied",
      changed: true,
      count: 1,
    });
    expect(askRows().map((r) => r.listId)).toEqual([TARGET]);
    now += ASK_HOLD_MS;
    await notifier().tick();
    expect(sent.map((s) => s.payload.body)).toEqual([
      "Sam would like you to add items to the “Target” list.",
      "Claude asked Alex to add items to the “Target” list for you.",
    ]);
  });

  it("sends nothing, and no inbox entry, when each list is canceled", async () => {
    seedLists();
    ask([COSTCO], SAM, { via: "mcp" });
    cancel([COSTCO]);
    now += ASK_HOLD_MS;
    await notifier().tick();
    expect(sent).toEqual([]);
    expect(inbox(ALEX.id)).toEqual([]);
    expect(inbox(SAM.id)).toEqual([]);
    // Not in the history.
    expect(
      readHistory(
        { userId: ALEX.id, actions: ["asked_to_add"], limit: 10 },
        db,
      ),
    ).toEqual([]);
  });

  it("does not change a request that went out, or one of another person", async () => {
    seedLists();
    ask([COSTCO]);
    await notifier().tick();
    ask([TARGET], ALEX);
    expect(cancel([COSTCO, TARGET])).toMatchObject({
      changed: false,
      count: 0,
    });
    expect(askRows().map((r) => [r.actorId, r.listId])).toEqual([
      [SAM.id, COSTCO],
      [ALEX.id, TARGET],
    ]);
  });

  it("groups the requests through MCP of one hold in one push", async () => {
    seedLists();
    ask([COSTCO], SAM, { via: "mcp", agent: "claude" });
    now += ASK_HOLD_MS - 1;
    // A wrong list, canceled, and the correct list, in a new call.
    ask([TARGET, GIFTS], SAM, { via: "mcp", agent: "claude" });
    const n = notifier();
    await n.tick();
    expect(sent).toEqual([]);
    // The hold starts again at the last request.
    now += ASK_HOLD_MS;
    await n.tick();
    expect(sent.map((s) => [s.userId, s.payload.body])).toEqual([
      [
        ALEX.id,
        "Sam would like you to add items to the “Costco” and “Target” lists.",
      ],
      [
        SAM.id,
        "Claude asked Alex to add items to the “Costco” and “Target” lists for you.",
      ],
    ]);
    expect(inbox(ALEX.id)).toHaveLength(1);
  });

  it("lets the person ask about the list again at once", async () => {
    seedLists();
    ask([COSTCO], SAM, { via: "mcp" });
    cancel([COSTCO]);
    expect(ask([COSTCO], SAM, { via: "mcp" })).toMatchObject({ count: 1 });
  });

  it("stops a request that the notifier read before the cancel", async () => {
    seedLists();
    ask([COSTCO]);
    ask([TARGET]);
    const n = new Notifier({
      db,
      now: () => now,
      allowlist: ALLOWED,
      // The cancel comes while the first push goes out.
      send: async (userId, payload) => {
        sent.push({ userId, payload });
        cancel([TARGET]);
      },
      canPush: () => true,
    });
    await n.tick();
    expect(sent.map((s) => s.payload.tag)).toEqual([`ask:${COSTCO}`]);
    expect(inbox(ALEX.id)).toHaveLength(1);
  });
});
