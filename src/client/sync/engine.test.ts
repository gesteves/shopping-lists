// The client and the server together: the engine's fetch goes to the real
// push and pull handlers, on a temporary SQLite database.
import "fake-indexeddb/auto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/client";
import { items as serverItems, lists as serverLists } from "@/db/schema";
import { applyOps, setAutoSections } from "@/server/ops";
import { handlePull, handlePush } from "@/server/sync";
import { HlcClock, MAX_DRIFT_MS, parse, serialize } from "@/shared/hlc";
import { opSchema, type Op } from "@/shared/ops";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { ClientDb, getMeta, setMeta } from "../db";
import type { ListRecord, PullResponse } from "@/shared/sync";
import { readList } from "../queries";
import {
  SyncEngine,
  type MergedDetail,
  type RejectedDetail,
  type Timers,
} from "./engine";
import {
  clearForSignOut,
  CLOCK_OFFSET_SLACK_MS,
  loadClock,
  mutateLocal,
  rebuildView,
  resetForUser,
  savePullPage,
  type OpRequest,
} from "./local";

const LIST = "11111111-1111-4111-8111-111111111111";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let serverDb: Db;
let serverClock: HlcClock;
let db: ClientDb;
let dbCount = 0;

/** The fake network. */
const net = {
  online: true,
  authorized: true,
  pushes: 0,
  pulls: 0,
  /** The pull gives 500. */
  failPull: false,
  /** This pull (1 is the first) gives 500. */
  failPullAt: null as number | null,
  /** Each op that went in a push. */
  pushed: [] as Op[],
  /** A push with more ops gets 413. */
  maxOps: Infinity,
  /** A push with this opId gets 400, as an op that the server refuses. */
  poison: null as string | null,
};

/** The real time. Some tests move Date.now of the device. */
const realNow = Date.now.bind(Date);

const fakeFetch: typeof fetch = async (input, init) => {
  if (!net.online) throw new TypeError("Failed to fetch");
  if (!net.authorized) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = new URL(String(input), "http://localhost");
  const request = new Request(url, {
    method: init?.method,
    headers: init?.headers,
    body: init?.body,
  });
  if (url.pathname === "/api/sync/push") {
    net.pushes++;
    const { ops } = JSON.parse(String(init?.body)) as { ops: Op[] };
    if (ops.length > net.maxOps) {
      return Response.json({ error: "too_large" }, { status: 413 });
    }
    if (ops.some((op) => op.opId === net.poison)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    net.pushed.push(...ops);
    return handlePush(
      request,
      { id: SAM.id },
      { db: serverDb, clock: serverClock, now: realNow },
    );
  }
  if (url.pathname === "/api/sync/pull") {
    net.pulls++;
    if (net.failPull || net.pulls === net.failPullAt) {
      return new Response(null, { status: 500 });
    }
    return handlePull(request, SAM.id, { db: serverDb, now: realNow });
  }
  return new Response(null, { status: 404 });
};

/** Timers that run only when the test says so. */
function manualTimers() {
  const pending = new Set<{ fn: () => void; ms: number }>();
  const timers: Timers & { pending: typeof pending; runAll(): void } = {
    pending,
    set(fn, ms) {
      const handle = { fn, ms };
      pending.add(handle);
      return handle;
    },
    clear(handle) {
      pending.delete(handle as { fn: () => void; ms: number });
    },
    runAll() {
      const due = [...pending];
      pending.clear();
      for (const t of due) t.fn();
    },
  };
  return timers;
}

function makeEngine(timers = manualTimers()) {
  const engine = new SyncEngine({ db, fetch: fakeFetch, timers });
  const rejected: RejectedDetail[] = [];
  const merged: MergedDetail[] = [];
  engine.events.addEventListener("rejected", (e) =>
    rejected.push((e as CustomEvent<RejectedDetail>).detail),
  );
  engine.events.addEventListener("merged", (e) =>
    merged.push((e as CustomEvent<MergedDetail>).detail),
  );
  return { engine, timers, rejected, merged };
}

/** The item on the server. */
function serverItem(id: string) {
  return serverDb
    .select()
    .from(serverItems)
    .where(eq(serverItems.id, id))
    .get();
}

/** A change on the server from a different device, by Alex. */
function serverWrite(request: OpRequest) {
  const node = "4d4d4d4d-0000-4000-8000-000000000000";
  const clock = new HlcClock(node, undefined, realNow);
  const op = opSchema.parse({
    opId: crypto.randomUUID(),
    clientId: node,
    hlc: clock.now(),
    ...request,
  });
  return applyOps(ALEX, "app", [op], { db: serverDb, clock: serverClock });
}

beforeEach(async () => {
  serverDb = createTestDb();
  serverClock = new HlcClock("server", undefined, realNow);
  Object.assign(net, {
    online: true,
    authorized: true,
    pushes: 0,
    pulls: 0,
    failPull: false,
    failPullAt: null,
    pushed: [],
    maxOps: Infinity,
    poison: null,
  });
  db = new ClientDb(`test-${++dbCount}`);
  await resetForUser(db, SAM.id);
});

afterEach(async () => {
  vi.restoreAllMocks();
  serverDb.$client.close();
  db.close();
});

/** A list with one item, synced. */
async function seed() {
  await mutateLocal(db, {
    type: "createList",
    args: { listId: LIST, name: "Pierre’s General Store" },
  });
  await mutateLocal(db, {
    type: "addItem",
    args: { itemId: ITEM, listId: LIST, name: "Milk" },
  });
  await makeEngine().engine.sync();
  net.pushes = 0;
  net.pulls = 0;
}

describe("mutate", () => {
  it("applies a change at once and adds it to the outbox", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: " Pierre’s General Store " },
    });
    const op = await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM, listId: LIST, name: "Milk" },
    });

    expect(await readList(db, LIST)).toMatchObject({
      list: { name: "Pierre’s General Store", createdBy: SAM.id, seq: 0 },
      items: [{ id: ITEM, name: "Milk", quantity: 1, checked: false }],
    });
    const outbox = await db.outbox.orderBy("seq").toArray();
    expect(outbox.map((e) => e.op.type)).toEqual(["createList", "addItem"]);
    expect(op.clientId).toBe(await getMeta(db, "clientId"));
    // The HLCs increase, and the meta table keeps the last one.
    expect(outbox[0].op.hlc < outbox[1].op.hlc).toBe(true);
    expect(await getMeta(db, "hlc")).toBe(op.hlc);
    // The server has nothing yet.
    expect(serverDb.select().from(serverLists).all()).toEqual([]);
  });

  it("writes nothing for an op that is not valid", async () => {
    await expect(
      mutateLocal(db, { type: "createList", args: { listId: LIST, name: "" } }),
    ).rejects.toThrow();
    expect(await db.outbox.count()).toBe(0);
    expect(await db.lists.count()).toBe(0);
  });
});

describe("sync", () => {
  it("flushes the outbox, and the view matches the server", async () => {
    await seed();
    expect(await db.outbox.count()).toBe(0);
    expect(serverDb.select().from(serverItems).all()).toHaveLength(1);
    expect(await getMeta(db, "cursor")).toBe(2);
    const view = await readList(db, LIST);
    expect(view?.list.seq).toBe(1);
    expect(view?.items[0].seq).toBe(2);
    expect(await db.users.count()).toBe(2);
  });

  it("re-applies the pending ops after a pull", async () => {
    await seed();
    serverWrite({
      type: "renameList",
      args: { listId: LIST, name: "JojaMart" },
    });
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });

    // A pull without a push: the check is still pending.
    const res = handlePull(
      new Request("http://localhost/api/sync/pull?since=2"),
      SAM.id,
      { db: serverDb },
    );
    await savePullPage(db, await res.json());
    await rebuildView(db);

    const view = await readList(db, LIST);
    expect(view?.list.name).toBe("JojaMart");
    expect(view?.items[0].checked).toBe(true);
    expect((await db.serverItems.get(ITEM))?.checked).toBe(false);
    expect(await db.outbox.count()).toBe(1);
  });

  it("reverts a rejected op and sends a rejected event", async () => {
    await seed();
    serverWrite({ type: "deleteList", args: { listId: LIST } });
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "Eggs" },
    });
    expect((await readList(db, LIST))?.items).toHaveLength(2);

    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(rejected).toEqual([
      {
        op: expect.objectContaining({ type: "addItem" }),
        reason: "list_deleted",
      },
    ]);
    expect(await db.items.get(ITEM_2)).toBeUndefined();
    expect(await readList(db, LIST)).toBeNull();
    expect(await db.outbox.count()).toBe(0);
  });

  it("drops the local row of a merged add", async () => {
    await seed();
    serverWrite({
      type: "addItem",
      args: { itemId: crypto.randomUUID(), listId: LIST, name: "Eggs" },
    });
    // This device does not have Alex's eggs yet.
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "eggs" },
    });

    await makeEngine().engine.sync();

    const names = (await readList(db, LIST))?.items.map((i) => i.name);
    expect(names?.sort()).toEqual(["Eggs", "Milk"]);
    expect(await db.items.get(ITEM_2)).toBeUndefined();
  });

  it("keeps offline writes after a reload and syncs them when online", async () => {
    await seed();
    net.online = false;
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    const offline = makeEngine();
    await offline.engine.sync();
    expect(offline.engine.getStatus().state).toBe("error");
    expect(await db.outbox.count()).toBe(1);

    // A reload: a new connection to the same database, and a new engine.
    const name = db.name;
    db.close();
    db = new ClientDb(name);
    expect(await db.outbox.count()).toBe(1);
    expect((await readList(db, LIST))?.items[0].checked).toBe(true);

    net.online = true;
    const online = makeEngine();
    await online.engine.sync();
    expect(online.engine.getStatus().state).toBe("idle");
    expect(await db.outbox.count()).toBe(0);
    expect(
      serverDb.select().from(serverItems).where(eq(serverItems.id, ITEM)).get()
        ?.checked,
    ).toBe(true);
  });

  it("keeps the outbox on a 401, and syncs after a new sign-in", async () => {
    await seed();
    net.authorized = false;
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    const { engine, timers } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("unauthorized");
    expect(await db.outbox.count()).toBe(1);
    expect((await readList(db, LIST))?.items[0].checked).toBe(true);
    // No retry: it waits for a trigger.
    expect(timers.pending.size).toBe(0);

    net.authorized = true;
    await engine.sync();
    expect(engine.getStatus().state).toBe("idle");
    expect(await db.outbox.count()).toBe(0);
  });

  it("runs one sync at a time", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: "Oasis" },
    });
    const { engine } = makeEngine();
    const first = engine.sync();
    const second = engine.sync();
    expect(second).toBe(first);
    await first;
    // The second call made one more run, with an empty outbox.
    expect(net.pushes).toBe(1);
    expect(net.pulls).toBe(2);
  });

  it("backs off after each error and starts again after a success", async () => {
    net.online = false;
    const { engine, timers } = makeEngine();
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      await engine.sync();
      waits.push([...timers.pending][0].ms);
      timers.pending.clear();
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000]);

    net.online = true;
    await engine.sync();
    expect(engine.getStatus()).toMatchObject({ state: "idle" });
    expect(engine.getStatus().lastSyncAt).not.toBeNull();

    net.online = false;
    await engine.sync();
    expect([...timers.pending][0].ms).toBe(1000);
  });

  it("reports the first failure of a streak only, online (#147)", async () => {
    const errors: unknown[] = [];
    let fail = true;
    const engine = new SyncEngine({
      db,
      fetch: async (...args) => {
        if (fail) throw new TypeError("Load failed");
        return fakeFetch(...args);
      },
      timers: manualTimers(),
      isOnline: () => true,
      onError: (error) => errors.push(error),
    });
    await engine.sync();
    await engine.sync();
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(TypeError);
    fail = false;
    await engine.sync();
    fail = true;
    await engine.sync();
    expect(errors).toHaveLength(2);
  });

  it("caps the backoff", async () => {
    net.online = false;
    const timers = manualTimers();
    const engine = new SyncEngine({
      db,
      fetch: fakeFetch,
      timers,
      backoffMs: 1000,
      maxBackoffMs: 5000,
    });
    for (let i = 0; i < 5; i++) await engine.sync();
    expect([...timers.pending][0].ms).toBe(5000);
  });

  it("debounces local writes", async () => {
    const { engine, timers } = makeEngine();
    engine.notifyWrite();
    engine.notifyWrite();
    engine.notifyWrite();
    expect([...timers.pending].map((t) => t.ms)).toEqual([300]);
    engine.poke();
    expect([...timers.pending].map((t) => t.ms)).toEqual([0]);
  });

  it("drops an op that is no longer valid, and pushes the others", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: "Oasis" },
    });
    // An op from an old app version that the schema now refuses.
    const [entry] = await db.outbox.toArray();
    await db.outbox.add({
      opId: crypto.randomUUID(),
      op: { ...entry.op, opId: crypto.randomUUID(), type: "explode" } as never,
    });

    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(rejected.map((r) => r.reason)).toEqual(["invalid"]);
    expect(await db.outbox.count()).toBe(0);
    expect(serverDb.select().from(serverLists).all()).toHaveLength(1);
  });

  it("pulls all the rows one time, for the summary keys (#143)", async () => {
    await seed();
    expect(await getMeta(db, "summaryKeys")).toBe(true);
    // A device with rows from before #143.
    const old = async () => {
      const row: Partial<ListRecord> = { ...(await db.serverLists.get(LIST)) };
      delete row.summaryKey;
      await db.serverLists.put(row as ListRecord);
    };
    await old();
    await db.meta.delete("summaryKeys");
    await makeEngine().engine.sync();
    expect(await db.serverLists.get(LIST)).toHaveProperty("summaryKey", null);
    expect(await getMeta(db, "summaryKeys")).toBe(true);
    expect((await readList(db, LIST))?.items).toHaveLength(1);

    // Only one time: the next pull starts at the cursor.
    await old();
    await makeEngine().engine.sync();
    expect(await db.serverLists.get(LIST)).not.toHaveProperty("summaryKey");
  });

  it("pulls every page", async () => {
    await seed();
    const ops = Array.from({ length: 600 }, (_, n) => ({
      type: "addItem" as const,
      args: { itemId: crypto.randomUUID(), listId: LIST, name: `Item ${n}` },
    }));
    for (const op of ops) serverWrite(op);

    await makeEngine().engine.sync();
    expect(net.pulls).toBe(2);
    expect((await readList(db, LIST))?.items).toHaveLength(601);
  });

  it("keeps if the server makes summaries (#143)", async () => {
    const page = {
      reset: false,
      lists: [],
      items: [],
      users: [],
      hlc: null,
      cursor: 0,
      hasMore: false,
      purgedSeq: 0,
      now: Date.now(),
    };
    await savePullPage(db, { ...page, summaries: true });
    expect(await getMeta(db, "summaries")).toBe(true);
    // An older server sends no `summaries`.
    await savePullPage(db, page as unknown as PullResponse);
    expect(await getMeta(db, "summaries")).toBe(false);
  });

  it("keeps the preferences of the user for offline (#241)", async () => {
    const page: PullResponse = {
      reset: false,
      lists: [],
      items: [],
      users: [],
      hlc: null,
      cursor: 0,
      hasMore: false,
      purgedSeq: 0,
      summaries: false,
      now: Date.now(),
    };
    await savePullPage(db, { ...page, preferences: { emojiShower: false } });
    expect(await getMeta(db, "preferences")).toEqual({ emojiShower: false });
    // An older server sends none: the last ones stay.
    await savePullPage(db, page);
    expect(await getMeta(db, "preferences")).toEqual({ emojiShower: false });
    await savePullPage(db, { ...page, preferences: { emojiShower: true } });
    expect(await getMeta(db, "preferences")).toEqual({ emojiShower: true });
  });

  it("deletes the server layer on a reset", async () => {
    await seed();
    await savePullPage(db, {
      reset: true,
      lists: [],
      items: [],
      users: [],
      hlc: null,
      cursor: 0,
      hasMore: false,
      purgedSeq: 0,
      summaries: false,
      now: realNow(),
    });
    await rebuildView(db);
    expect(await db.lists.count()).toBe(0);
    expect(await getMeta(db, "cursor")).toBe(0);
  });

  it("keeps the purgedSeq and sends it as seen", async () => {
    await seed();
    const urls: string[] = [];
    const engine = new SyncEngine({
      db,
      timers: manualTimers(),
      fetch: (input, init) => {
        urls.push(String(input));
        return fakeFetch(input, init);
      },
    });
    await engine.sync();
    expect(await getMeta(db, "purgedSeq")).toBe(0);
    // The tag of the sections of the last pull goes too.
    expect(urls.at(-1)).toMatch(/^\/api\/sync\/pull\?since=2&seen=0&sections=/);
  });

  it("ends a hung request after the timeout, and tries again", async () => {
    await seed();
    const timers = manualTimers();
    const engine = new SyncEngine({
      db,
      timers,
      timeoutMs: 20,
      fetch: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal!.reason),
          );
        }),
    });
    await engine.sync();
    expect(engine.getStatus().state).toBe("error");
    expect([...timers.pending].map((t) => t.ms)).toEqual([1000]);
  });

  it("makes the batch smaller after a 413", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: "Oasis" },
    });
    for (let n = 0; n < 120; n++) {
      await mutateLocal(db, {
        type: "addItem",
        args: { itemId: crypto.randomUUID(), listId: LIST, name: `Item ${n}` },
      });
    }
    net.maxOps = 40;
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("idle");
    expect(rejected).toEqual([]);
    expect(await db.outbox.count()).toBe(0);
    expect(serverDb.select().from(serverItems).all()).toHaveLength(120);
  });

  it("finds an op that the server refuses with 400, and drops only it", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: "Oasis" },
    });
    const ops: Op[] = [];
    for (let n = 0; n < 9; n++) {
      ops.push(
        await mutateLocal(db, {
          type: "addItem",
          args: {
            itemId: crypto.randomUUID(),
            listId: LIST,
            name: `Item ${n}`,
          },
        }),
      );
    }
    net.poison = ops[6].opId;
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("idle");
    expect(rejected).toEqual([{ op: ops[6], reason: "invalid" }]);
    expect(await db.outbox.count()).toBe(0);
    const names = serverDb
      .select()
      .from(serverItems)
      .all()
      .map((i) => i.name);
    expect(names).toHaveLength(8);
    expect(names).not.toContain("Item 6");
  });

  it("rebuilds the view after a push, also when the pull fails", async () => {
    await seed();
    serverWrite({ type: "deleteList", args: { listId: LIST } });
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "Eggs" },
    });
    net.failPull = true;
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("error");
    expect(rejected.map((r) => r.reason)).toEqual(["list_deleted"]);
    expect(await db.outbox.count()).toBe(0);
    // No ghost row of the refused add.
    expect(await db.items.get(ITEM_2)).toBeUndefined();
  });
});

describe("a run that stops before the view rebuild (#175)", () => {
  const OTHER = "33333333-3333-4333-8333-333333333333";

  it("rebuilds the view in the next run after a pull page was saved", async () => {
    await seed();
    serverWrite({ type: "createList", args: { listId: OTHER, name: "Joja" } });
    // A navigation stops the page after savePullPage commits, and before
    // rebuildView.
    const cursor = (await getMeta(db, "cursor")) ?? 0;
    const page = (await (
      await fakeFetch(`/api/sync/pull?since=${cursor}`)
    ).json()) as PullResponse;
    await savePullPage(db, page);
    expect(await db.serverLists.get(OTHER)).toBeDefined();
    expect(await db.lists.get(OTHER)).toBeUndefined();

    // The new page: the pull has no new rows.
    await makeEngine().engine.sync();
    expect(await db.lists.get(OTHER)).toMatchObject({ name: "Joja" });
  });

  it("does not rebuild the view when nothing changed", async () => {
    await seed();
    const spy = vi.spyOn(db.lists, "bulkPut");
    await makeEngine().engine.sync();
    await makeEngine().engine.sync();
    expect(spy).not.toHaveBeenCalled();
    expect(await getMeta(db, "viewStale")).toBeUndefined();
  });
});

describe("a pull with no changes (#183)", () => {
  /** Each write to the client database: `table:type:key`. */
  async function recordWrites(): Promise<string[]> {
    const writes: string[] = [];
    db.close();
    db.use({
      stack: "dbcore",
      name: "record-writes",
      create: (down) => ({
        ...down,
        table: (name) => {
          const table = down.table(name);
          return {
            ...table,
            mutate: (req) => {
              const keys =
                req.type === "deleteRange"
                  ? ["range"]
                  : req.type === "delete"
                    ? req.keys
                    : (req.keys ?? req.values.map(() => "?"));
              for (const key of keys)
                writes.push(`${name}:${req.type}:${String(key)}`);
              return table.mutate(req);
            },
          };
        },
      }),
    });
    await db.open();
    return writes;
  }

  it("writes no row and no meta value", async () => {
    await seed();
    const writes = await recordWrites();
    const { engine } = makeEngine();
    await engine.sync();
    expect(net.pulls).toBe(1);
    expect(writes).toEqual([]);
  });

  it("writes the clock offset only when it moves more than the slack", async () => {
    await seed();
    const offset = (await getMeta(db, "clockOffset")) ?? 0;
    vi.spyOn(Date, "now").mockImplementation(
      () => realNow() - CLOCK_OFFSET_SLACK_MS / 2,
    );
    await makeEngine().engine.sync();
    expect(await getMeta(db, "clockOffset")).toBe(offset);

    vi.spyOn(Date, "now").mockImplementation(
      () => realNow() - 3 * CLOCK_OFFSET_SLACK_MS,
    );
    await makeEngine().engine.sync();
    expect(await getMeta(db, "clockOffset")).toBeGreaterThan(
      offset + 2 * CLOCK_OFFSET_SLACK_MS,
    );
  });

  it("writes a user only when it changed", async () => {
    await seed();
    const spy = vi.spyOn(db.users, "bulkPut");
    await makeEngine().engine.sync();
    expect(spy).not.toHaveBeenCalled();
    await db.users.update(ALEX.id, { name: "Old name" });
    await makeEngine().engine.sync();
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await db.users.get(ALEX.id))?.name).not.toBe("Old name");
  });
});

describe("an applied op and a failed pull", () => {
  it("keeps the change in the view until a pull brings it", async () => {
    await seed();
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "Eggs" },
    });
    net.failPull = true;
    const { engine } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("error");
    // The server has it, and the view keeps it.
    expect(
      serverDb
        .select()
        .from(serverItems)
        .where(eq(serverItems.id, ITEM_2))
        .get(),
    ).toBeDefined();
    expect(await db.items.get(ITEM_2)).toBeDefined();
    expect(await db.outbox.toArray()).toEqual([
      expect.objectContaining({ acked: true }),
    ]);

    // The next run does not push it again, and the pull removes it.
    net.failPull = false;
    net.pushes = 0;
    await engine.sync();
    expect(net.pushes).toBe(0);
    expect(await db.outbox.count()).toBe(0);
    expect((await db.items.get(ITEM_2))?.name).toBe("Eggs");
  });
});

describe("a device clock that is too far ahead", () => {
  const AHEAD = MAX_DRIFT_MS + 10 * 60_000;

  it("stamps the op again with the server time, and keeps the edit", async () => {
    await seed();
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + AHEAD);
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(rejected).toEqual([]);
    expect(await db.outbox.count()).toBe(0);
    expect(
      serverDb.select().from(serverItems).where(eq(serverItems.id, ITEM)).get()
        ?.checked,
    ).toBe(true);
    expect(net.pushes).toBe(2);
  });

  it("drops the op if the server refuses it again", async () => {
    await seed();
    // The server clock is far behind, thus the new stamp is also refused.
    serverClock = new HlcClock("server", undefined, () => realNow() - AHEAD);
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(rejected.map((r) => r.reason)).toEqual(["clock_ahead"]);
    expect(await db.outbox.count()).toBe(0);
    expect(net.pushes).toBe(2);
  });

  it("starts the clock again from now when the stored HLC is too far ahead", async () => {
    await seed();
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + AHEAD);
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    vi.restoreAllMocks();

    const op = await mutateLocal(db, {
      type: "uncheck",
      args: { itemId: ITEM },
    });
    expect(parse(op.hlc).wall).toBeLessThanOrEqual(realNow());
  });
});

describe("resetForUser", () => {
  it("deletes the local data when a different user signs in", async () => {
    await seed();
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    await resetForUser(db, SAM.id);
    expect(await db.outbox.count()).toBe(1);

    await resetForUser(db, ALEX.id);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.lists.count()).toBe(0);
    expect(await getMeta(db, "cursor")).toBeUndefined();
    expect(await getMeta(db, "userId")).toBe(ALEX.id);
    // The device keeps its client ID and its clock.
    expect(await getMeta(db, "clientId")).toBeDefined();
  });
});

describe("a device clock that is slow (#115)", () => {
  const SLOW = 10 * 60_000;

  it("keeps an edit after a pull of a newer change", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() - SLOW);
    await seed();
    expect(await getMeta(db, "clockOffset")).toBeGreaterThan(SLOW - 5000);
    serverWrite({
      type: "updateItem",
      args: { itemId: ITEM, fields: { notes: "Alex" } },
    });
    await makeEngine().engine.sync();
    expect((await db.items.get(ITEM))?.notes).toBe("Alex");

    await mutateLocal(db, {
      type: "updateItem",
      args: { itemId: ITEM, fields: { notes: "Sam" } },
    });
    await makeEngine().engine.sync();
    expect(serverItem(ITEM)?.notes).toBe("Sam");
    expect((await db.items.get(ITEM))?.notes).toBe("Sam");
  });

  it("loadClock compares the stored HLC with the server time", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() - SLOW);
    const stored = serialize({ wall: realNow(), counter: 3, node: "x" });
    await setMeta(db, "hlc", stored);

    // With no offset, the stored HLC looks ahead: the clock starts again.
    let { clock } = await loadClock(db);
    expect(parse(clock.now()).wall).toBeLessThan(realNow() - SLOW + 1000);

    // With the offset, it is not ahead: the next HLC sorts after it.
    await setMeta(db, "clockOffset", SLOW);
    ({ clock } = await loadClock(db));
    expect(clock.now() > stored).toBe(true);
  });

  it("loadClock starts again from the server time on a fast device", async () => {
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + SLOW);
    await setMeta(
      db,
      "hlc",
      serialize({ wall: realNow() + SLOW, counter: 0, node: "x" }),
    );
    await setMeta(db, "clockOffset", -SLOW);
    const { clock } = await loadClock(db);
    const wall = parse(clock.now()).wall;
    expect(Math.abs(wall - realNow())).toBeLessThan(1000);
  });
});

describe("a merged add (#115)", () => {
  const EGGS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  async function addEggs() {
    await seed();
    serverWrite({
      type: "addItem",
      args: { itemId: EGGS, listId: LIST, name: "Eggs" },
    });
    // This device does not have Alex's eggs yet.
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "eggs" },
    });
    return mutateLocal(db, {
      type: "updateItem",
      args: { itemId: ITEM_2, fields: { notes: "Brown" } },
    });
  }

  it("applies a later op of the same push to the merged item", async () => {
    const edit = await addEggs();
    const { engine, rejected, merged } = makeEngine();
    await engine.sync();

    expect(rejected).toEqual([]);
    expect(merged.map((m) => m.into)).toEqual([EGGS]);
    expect(serverItem(EGGS)?.notes).toBe("Brown");
    expect(await db.outbox.count()).toBe(0);
    expect((await db.items.get(EGGS))?.notes).toBe("Brown");
    expect(await db.items.get(ITEM_2)).toBeUndefined();
    // The server kept a rejection for the first opId: the op got a new one.
    const again = net.pushed.filter((op) => op.type === "updateItem");
    expect(again.map((op) => op.args)).toEqual([
      { itemId: ITEM_2, fields: { notes: "Brown" } },
      { itemId: EGGS, fields: { notes: "Brown" } },
    ]);
    expect(again[1].opId).not.toBe(edit.opId);
  });

  it("changes the item of a later op in the outbox, and keeps its opId", async () => {
    const edit = await addEggs();
    // Each push has one op.
    net.maxOps = 1;
    const { engine, rejected } = makeEngine();
    await engine.sync();

    expect(rejected).toEqual([]);
    expect(serverItem(EGGS)?.notes).toBe("Brown");
    const pushed = net.pushed.filter((op) => op.type === "updateItem");
    expect(pushed).toEqual([
      expect.objectContaining({
        opId: edit.opId,
        args: { itemId: EGGS, fields: { notes: "Brown" } },
      }),
    ]);
  });

  it("sends the merged event for a duplicate when the first response was lost", async () => {
    await seed();
    serverWrite({
      type: "addItem",
      args: { itemId: EGGS, listId: LIST, name: "Eggs" },
    });
    const add = await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "eggs" },
    });
    // The server applied the push, but the response did not arrive.
    await handlePush(
      new Request("http://localhost/api/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: add.clientId, ops: [add] }),
      }),
      { id: SAM.id },
      { db: serverDb, clock: serverClock, now: realNow },
    );

    const { engine, merged } = makeEngine();
    await engine.sync();
    expect(merged).toEqual([{ op: add, into: EGGS, changed: false }]);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.items.get(ITEM_2)).toBeUndefined();
  });
});

describe("a reset pull (#115)", () => {
  /** 600 items on the server, synced, and a row that the server purged. */
  async function seedMany() {
    await seed();
    for (let n = 0; n < 600; n++) {
      serverWrite({
        type: "addItem",
        args: { itemId: crypto.randomUUID(), listId: LIST, name: `Item ${n}` },
      });
    }
    await makeEngine().engine.sync();
    const gone = { ...(await db.serverItems.get(ITEM))!, id: ITEM_2 };
    await db.serverItems.put(gone);
    await rebuildView(db);
    expect(await db.items.count()).toBe(602);
    // A cursor after the last seq of the server makes a reset.
    await setMeta(db, "cursor", 100_000);
    net.pulls = 0;
  }

  it("keeps the view when page 2 fails", async () => {
    await seedMany();
    net.failPullAt = 2;
    const { engine } = makeEngine();
    await engine.sync();

    expect(engine.getStatus().state).toBe("error");
    expect(net.pulls).toBe(2);
    expect(await db.items.count()).toBe(602);
    expect(await db.serverItems.count()).toBe(602);
    expect(await getMeta(db, "resetting")).toBeDefined();

    // The next run ends the reset. Only then the purged row goes.
    await engine.sync();
    expect(engine.getStatus().state).toBe("idle");
    expect(await db.items.get(ITEM_2)).toBeUndefined();
    expect(await db.items.count()).toBe(601);
    expect(await getMeta(db, "resetting")).toBeUndefined();
  });

  it("deletes the rows that the server does not have after the last page", async () => {
    await seedMany();
    await makeEngine().engine.sync();
    expect(net.pulls).toBe(2);
    expect(await db.serverItems.get(ITEM_2)).toBeUndefined();
    expect(await db.items.count()).toBe(601);
  });
});

describe("the push limit (#115)", () => {
  it("schedules a sync when ops are still pending", async () => {
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST, name: "Oasis" },
    });
    for (let n = 0; n < 120; n++) {
      await mutateLocal(db, {
        type: "addItem",
        args: { itemId: crypto.randomUUID(), listId: LIST, name: `Item ${n}` },
      });
    }
    net.maxOps = 1;
    const { engine, timers } = makeEngine();
    await engine.sync();
    expect(await db.outbox.count()).toBeGreaterThan(0);
    expect([...timers.pending].map((t) => t.ms)).toEqual([0]);

    for (let run = 0; run < 5 && (await db.outbox.count()) > 0; run++) {
      timers.pending.clear();
      await engine.sync();
    }
    expect(await db.outbox.count()).toBe(0);
    expect(serverDb.select().from(serverItems).all()).toHaveLength(120);
    expect(timers.pending.size).toBe(0);
  });
});

describe("resetForUser and an undecided user check (#115)", () => {
  const LIST_2 = "22222222-2222-4222-8222-222222222222";

  it("keeps the ops of the new user", async () => {
    await seed();
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    // The page of Alex made a write before the check.
    await mutateLocal(
      db,
      { type: "createList", args: { listId: LIST_2, name: "JojaMart" } },
      ALEX.id,
    );

    await resetForUser(db, ALEX.id);
    const outbox = await db.outbox.toArray();
    expect(outbox.map((e) => e.op.type)).toEqual(["createList"]);
    expect(await db.serverLists.count()).toBe(0);
    expect(await db.lists.toArray()).toEqual([
      expect.objectContaining({ id: LIST_2, createdBy: ALEX.id }),
    ]);
    expect(await db.items.count()).toBe(0);
  });
});

describe("the section of a name on another list (#182)", () => {
  const LIST_2 = "22222222-2222-4222-8222-222222222222";
  const ITEM_3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  /** Milk in Dairy on list 1, Bread from Claude on list 1, and list 2. */
  async function seedSections() {
    await seed();
    serverWrite({
      type: "updateItem",
      args: { itemId: ITEM, fields: { section: "dairy-eggs" } },
    });
    serverWrite({
      type: "addItem",
      args: { itemId: ITEM_3, listId: LIST, name: "Bread" },
    });
    setAutoSections([{ key: "bread", section: "bakery" }], { db: serverDb });
    await mutateLocal(db, {
      type: "createList",
      args: { listId: LIST_2, name: "JojaMart" },
    });
    await makeEngine().engine.sync();
    expect((await db.items.get(ITEM))?.section).toBe("dairy-eggs");
    expect((await db.items.get(ITEM_3))?.section).toBe("bakery");
    net.online = false;
  }

  it("gives an offline add the section at once", async () => {
    await seedSections();
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST_2, name: "milk" },
    });
    expect(await db.items.get(ITEM_2)).toMatchObject({
      section: "dairy-eggs",
      sectionAuto: true,
    });
  });

  it("gives an offline add the section of Claude at once", async () => {
    await seedSections();
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST_2, name: " BREAD " },
    });
    expect((await db.items.get(ITEM_2))?.section).toBe("bakery");
  });

  it("gives an offline rename the section at once", async () => {
    await seedSections();
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST_2, name: "Eggs" },
    });
    expect((await db.items.get(ITEM_2))?.section).toBeNull();
    await mutateLocal(db, {
      type: "updateItem",
      args: { itemId: ITEM_2, fields: { name: "Milk" } },
    });
    expect((await db.items.get(ITEM_2))?.section).toBe("dairy-eggs");
  });

  it("follows a local rename of the item that has the section", async () => {
    await seedSections();
    await mutateLocal(db, {
      type: "updateItem",
      args: { itemId: ITEM, fields: { name: "Oat milk" } },
    });
    await mutateLocal(db, {
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST_2, name: "oat  milk" },
    });
    expect((await db.items.get(ITEM_2))?.section).toBe("dairy-eggs");
  });
});

describe("rebuildView and the sections (#182)", () => {
  it("writes no section row when no section changed", async () => {
    await seed();
    expect(await db.sections.count()).toBeGreaterThan(0);
    await mutateLocal(db, { type: "check", args: { itemId: ITEM } });
    const put = vi.spyOn(db.sections, "bulkPut");
    // The name key of the view does not make an item row "changed".
    const putItems = vi.spyOn(db.items, "bulkPut");
    await rebuildView(db);
    expect(put).not.toHaveBeenCalled();
    expect(putItems).not.toHaveBeenCalled();
  });

  it("writes a section whose hints are different", async () => {
    await seed();
    const server = (await db.serverSections.get("bakery"))!;
    await db.sections.update("bakery", { hints: [...server.hints, "Bagels"] });
    await rebuildView(db);
    expect((await db.sections.get("bakery"))?.hints).toEqual(server.hints);
  });
});

describe("stop and sign-out (#181)", () => {
  /** A fetch whose pulls wait until `release()`. */
  function gatedFetch() {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let waiting = 0;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (String(input).includes("/api/sync/pull")) {
        waiting++;
        await gate;
      }
      return fakeFetch(input, init);
    };
    return { fetch, release, waiting: () => waiting };
  }

  beforeEach(() => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { visibilityState: "visible" }),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  /** Seed, then a change on the server that the next pull brings. */
  async function seedWithChange() {
    await seed();
    serverWrite({
      type: "addItem",
      args: { itemId: ITEM_2, listId: LIST, name: "Eggs" },
    });
  }

  /** Start the engine, and wait until its pull waits. */
  async function startWithPullInFlight() {
    const gated = gatedFetch();
    const timers = manualTimers();
    const engine = new SyncEngine({ db, fetch: gated.fetch, timers });
    const stop = engine.start();
    timers.runAll();
    await vi.waitFor(() => expect(gated.waiting()).toBe(1));
    return { engine, timers, gated, stop };
  }

  it("stop waits for the run in flight and starts no new run", async () => {
    await seedWithChange();
    const { engine, timers, gated } = await startWithPullInFlight();
    // A poke and a write during the run ask for one more run.
    engine.poke();
    engine.notifyWrite();
    void engine.sync();

    const stopped = engine.stop();
    let done = false;
    void stopped.then(() => (done = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    gated.release();
    await stopped;

    expect(net.pulls).toBe(1);
    expect(timers.pending.size).toBe(0);
    // After the stop, nothing starts a run.
    engine.poke();
    window.dispatchEvent(new Event("online"));
    await engine.sync();
    expect(timers.pending.size).toBe(0);
    expect(net.pulls).toBe(1);
  });

  it("a sign-out that waits for the stop leaves no row of the last user", async () => {
    await seedWithChange();
    const { engine, gated } = await startWithPullInFlight();
    const stopped = engine.stop();
    gated.release();
    await stopped;
    await clearForSignOut(db);

    for (const table of db.tables) {
      if (table.name !== "meta") expect(await table.count()).toBe(0);
    }
    const keys = await db.meta.toCollection().primaryKeys();
    expect(keys.sort()).toEqual(["clientId", "clockOffset", "hlc"]);
  });

  it("start after a stop syncs again", async () => {
    await seedWithChange();
    const { engine, gated } = await startWithPullInFlight();
    gated.release();
    await engine.stop();
    engine.start();
    await engine.sync();
    expect(net.pulls).toBe(2);
  });

  it("resetForUser deletes the rows that a run wrote after the sign-out", async () => {
    await seedWithChange();
    // A run that nobody waits for, for example in another tab.
    const { stop, gated } = await startWithPullInFlight();
    stop();
    await clearForSignOut(db);
    gated.release();
    await vi.waitFor(async () =>
      expect(await db.serverItems.count()).toBeGreaterThan(0),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    await resetForUser(db, ALEX.id);
    expect(await db.serverItems.count()).toBe(0);
    expect(await db.items.count()).toBe(0);
    expect(await db.users.count()).toBe(0);
    expect(await getMeta(db, "cursor")).toBeUndefined();
    expect(await getMeta(db, "userId")).toBe(ALEX.id);
  });
});

describe("resetForUser with no stored user (#181)", () => {
  const LIST_2 = "22222222-2222-4222-8222-222222222222";

  beforeEach(async () => {
    await seed();
    await clearForSignOut(db);
  });

  it("deletes nothing on a clean device", async () => {
    await resetForUser(db, ALEX.id);
    expect(await getMeta(db, "userId")).toBe(ALEX.id);
    expect(await getMeta(db, "clientId")).toBeDefined();
  });

  it("deletes the rows and keeps the ops of the new page", async () => {
    // A leftover row and cursor of the last user.
    await db.serverLists.put({
      ...(await readServerList()),
      id: LIST,
    });
    await setMeta(db, "cursor", 5);
    // The page of the new user made two writes before the check: one with
    // the user, one before the user was known.
    await mutateLocal(
      db,
      { type: "createList", args: { listId: LIST_2, name: "JojaMart" } },
      ALEX.id,
    );
    await mutateLocal(db, {
      type: "renameList",
      args: { listId: LIST_2, name: "Joja" },
    });

    await resetForUser(db, ALEX.id);
    expect(await db.serverLists.count()).toBe(0);
    expect(await getMeta(db, "cursor")).toBeUndefined();
    expect((await db.outbox.toArray()).map((e) => e.op.type)).toEqual([
      "createList",
      "renameList",
    ]);
    expect(await db.lists.toArray()).toEqual([
      expect.objectContaining({ id: LIST_2, name: "Joja" }),
    ]);
  });
});

/** A list row as the server sends it. */
async function readServerList(): Promise<ListRecord> {
  const page = (await (
    await handlePull(
      new Request("http://localhost/api/sync/pull?since=0"),
      SAM.id,
      { db: serverDb, now: realNow },
    )
  ).json()) as PullResponse;
  return page.lists[0];
}
