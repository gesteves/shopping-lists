import { eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import {
  activity,
  admins,
  items,
  nameSections,
  processedOps,
  storeSections,
} from "@/db/schema";
import { HlcClock, serialize } from "@/shared/hlc";
import { opSchema, type Op, type OpType } from "@/shared/ops";
import { prompts } from "@/prompts";
import { labelKey } from "@/shared/sections";
import { sectionKey } from "@/shared/section-key";
import { ALEX, SAM, createTestDb } from "@/test/db";
import { claudeMessage, fakeClaude } from "@/test/fake-claude";
import { bus } from "../bus";
import { applyOps, setAutoSections } from "../ops";
import { loadCatalog, makeCatalog, sectionsVersion } from "./catalog";
import {
  MODELS,
  classifyInput,
  configFromEnv,
  createClassifier,
  requestParams,
  type Classifier,
} from "./classify";
import { SectionWorker } from "./worker";

const PHONE = "1a1a1a1a-0000-4000-8000-000000000000";
const LIST = "11111111-1111-4111-8111-111111111111";
const LIST_2 = "22222222-2222-4222-8222-222222222222";
const ITEM = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ITEM_3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = 1_764_000_000_000;

let db: Db;
let clock: HlcClock;
let opCount = 0;
let wall = NOW - 100_000;
let unsorted: string[][];
const onUnsorted = ({ itemIds }: { itemIds: string[] }) =>
  unsorted.push(itemIds);

beforeEach(() => {
  db = createTestDb();
  // Sam is an admin: only an admin edits the sections (#201). Alex is not.
  db.insert(admins).values({ userId: SAM.id }).run();
  clock = new HlcClock("server", undefined, () => NOW);
  unsorted = [];
  bus.on("unsorted", onUnsorted);
});

afterEach(() => {
  bus.off("unsorted", onUnsorted);
  db.$client.close();
});

function op<T extends OpType>(type: T, args: Record<string, unknown>): Op {
  opCount++;
  wall += 1000;
  return opSchema.parse({
    opId: `00000000-0000-4000-8000-${String(opCount).padStart(12, "0")}`,
    clientId: PHONE,
    hlc: serialize({ wall, counter: 0, node: PHONE }),
    type,
    args,
  });
}

function apply(...ops: Op[]) {
  return applyOps(SAM, "app", ops, { db, clock, now: () => NOW });
}

function item(id = ITEM) {
  return db.select().from(items).where(eq(items.id, id)).get()!;
}

function activityCount() {
  return db.select().from(activity).all().length;
}

function seedList(listId = LIST, name = "Whole Foods") {
  apply(op("createList", { listId, name }));
}

/** The version of the live sections now. */
function version() {
  return loadCatalog(db).version;
}

describe("the catalog", () => {
  it("starts with the sections of the first migration, by label", () => {
    const catalog = loadCatalog(db);
    expect(catalog.keys).toHaveLength(27);
    expect(new Set(catalog.keys).size).toBe(27);
    for (const key of catalog.keys) {
      expect(key).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
    expect(catalog.keys).not.toContain("none");
    const labels = catalog.sections.map((s) => s.label);
    expect(labels).toEqual(
      [...labels].sort((a, b) => a.localeCompare(b, "en")),
    );
    expect(catalog.isValid("none")).toBe(true);
    expect(catalog.isValid("produce")).toBe(true);
    expect(catalog.isValid("nope")).toBe(false);
    expect(catalog.label("produce")).toBe("Produce");
  });

  it("makes a new version for a key, a label, a hint, or the prompt", () => {
    const sections = [{ key: "produce", label: "Produce", hints: ["Fruit"] }];
    const base = sectionsVersion(sections, "rules");
    expect(sectionsVersion(sections, "new rules")).not.toBe(base);
    expect(
      sectionsVersion([{ ...sections[0], hints: ["Fruit", "Herbs"] }], "rules"),
    ).not.toBe(base);
    expect(
      sectionsVersion([{ ...sections[0], key: "fresh" }], "rules"),
    ).not.toBe(base);
    expect(
      sectionsVersion([{ ...sections[0], label: "Fresh Produce" }], "rules"),
    ).not.toBe(base);
    // The order of the rows does not count.
    const two = [...sections, { key: "deli", label: "Deli", hints: [] }];
    expect(sectionsVersion(two, "rules")).toBe(
      sectionsVersion([...two].reverse(), "rules"),
    );
    expect(makeCatalog(sections).version).toBe(
      sectionsVersion(sections, prompts.sectionClassifier.template),
    );
    // The template has no section list.
    expect(prompts.sectionClassifier.template).not.toContain("Produce");
    // The model sees the label and the hints, never the key.
    const system = prompts.sectionClassifier.system([
      { key: "dairy-eggs", label: "Dairy & Cheese", hints: ["Milk"] },
    ]);
    expect(system).toContain("- Dairy & Cheese (Milk)");
    expect(system).not.toContain("dairy-eggs");
  });
});

describe("applyOps with sections", () => {
  it("keeps a section that a person selects, and remembers it for the name", () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Milk",
        section: "dairy-eggs",
      }),
    );
    expect(item()).toMatchObject({ section: "dairy-eggs", sectionAuto: false });
    expect(unsorted).toEqual([]);
    seedList(LIST_2, "Target");
    apply(op("addItem", { itemId: ITEM_2, listId: LIST_2, name: " milk " }));
    expect(item(ITEM_2)).toMatchObject({
      section: "dairy-eggs",
      sectionAuto: true,
    });
  });

  it("sends an item with no known section to the classifier", () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    expect(item()).toMatchObject({ section: null, sectionAuto: true });
    expect(unsorted).toEqual([[ITEM]]);
  });

  it("treats a key that is not in the file as Auto", () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Milk",
        section: "old-key",
      }),
    );
    expect(item()).toMatchObject({ section: null, sectionAuto: true });
  });

  it("changes only the section: no uncheck, no activity row", () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    apply(op("check", { itemId: ITEM }));
    const rows = activityCount();
    const result = apply(
      op("updateItem", { itemId: ITEM, fields: { section: "dairy-eggs" } }),
    );
    expect(result.results[0]).toMatchObject({
      status: "applied",
      changed: true,
    });
    expect(item()).toMatchObject({
      section: "dairy-eggs",
      sectionAuto: false,
      checked: true,
    });
    expect(activityCount()).toBe(rows);
  });

  it("goes back to Auto, and forgets the selection of the name", () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Milk",
        section: "dairy-eggs",
      }),
    );
    unsorted = [];
    apply(op("updateItem", { itemId: ITEM, fields: { section: null } }));
    expect(item()).toMatchObject({ section: null, sectionAuto: true });
    expect(db.select().from(nameSections).all()).toEqual([]);
    expect(unsorted).toEqual([[ITEM]]);
  });

  it("sorts an auto item again after a rename, but keeps a selection", () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }),
      op("addItem", {
        itemId: ITEM_2,
        listId: LIST,
        name: "Bread",
        section: "bakery",
      }),
    );
    setAutoSections([{ key: "milk", section: "dairy-eggs" }], { db });
    unsorted = [];
    apply(
      op("updateItem", { itemId: ITEM, fields: { name: "Nails" } }),
      op("updateItem", { itemId: ITEM_2, fields: { name: "Bagels" } }),
    );
    expect(item()).toMatchObject({ section: null, sectionAuto: true });
    expect(item(ITEM_2)).toMatchObject({
      section: "bakery",
      sectionAuto: false,
    });
    expect(unsorted).toEqual([[ITEM]]);
  });

  it("puts a selection in an add of a name that is on the list", () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    const rows = activityCount();
    const result = apply(
      op("addItem", {
        itemId: ITEM_2,
        listId: LIST,
        name: "milk",
        section: "dairy-eggs",
      }),
    );
    expect(result.results[0]).toMatchObject({ status: "merged", into: ITEM });
    expect(item()).toMatchObject({ section: "dairy-eggs", sectionAuto: false });
    // Not checked: the add changed only the section, thus no push.
    expect(activityCount()).toBe(rows);
  });
});

describe("sections with notes", () => {
  it("sorts the same name with other notes again, and keeps a selection for any notes", async () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Cheese" }),
      op("addItem", {
        itemId: ITEM_2,
        listId: LIST,
        name: "Cheese ",
        notes: "From the deli counter",
      }),
    );
    // "Cheese " is the same name: the add merged it. Use another list.
    seedList(LIST_2, "Smith’s");
    apply(
      op("addItem", {
        itemId: ITEM_3,
        listId: LIST_2,
        name: "Cheese",
        notes: "From the deli counter",
      }),
    );
    const inputs: { name: string; notes?: string }[] = [];
    const w = new SectionWorker({
      db,
      classify: async (batch) => {
        inputs.push(...batch);
        return batch.map((i) => (i.notes ? "deli" : "dairy-eggs"));
      },
    });
    w.add([ITEM, ITEM_3]);
    await w.idle();
    expect(inputs.map((i) => i.notes)).toEqual(["", "From the deli counter"]);
    expect(item(ITEM).section).toBe("dairy-eggs");
    expect(item(ITEM_3).section).toBe("deli");

    // New notes on an auto item: the section of those notes.
    apply(
      op("updateItem", {
        itemId: ITEM,
        fields: { notes: "from the deli counter" },
      }),
    );
    expect(item(ITEM).section).toBe("deli");

    // A selection is for the name, with any notes.
    apply(op("updateItem", { itemId: ITEM_3, fields: { section: "snacks" } }));
    seedList("33333333-3333-4333-8333-333333333333", "Target");
    apply(
      op("addItem", {
        itemId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        listId: "33333333-3333-4333-8333-333333333333",
        name: "Cheese",
        notes: "shredded",
      }),
    );
    expect(item("dddddddd-dddd-4ddd-8ddd-dddddddddddd").section).toBe("snacks");
  });

  it("sends the notes to Claude, cut, and no empty notes", () => {
    expect(
      classifyInput([
        { name: "Cheese", notes: "  deli counter ", list: "WF" },
        { name: "Milk", notes: "", list: "WF" },
        { name: "Eggs", notes: "x".repeat(500), list: "WF" },
      ]).items,
    ).toEqual([
      { id: 0, name: "Cheese", notes: "deli counter", list: "WF" },
      { id: 1, name: "Milk", list: "WF" },
      { id: 2, name: "Eggs", notes: "x".repeat(200), list: "WF" },
    ]);
  });
});

describe("setAutoSections", () => {
  it("sets the section of each auto item with the name, and never a selection", () => {
    seedList();
    seedList(LIST_2, "Target");
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }),
      op("addItem", { itemId: ITEM_2, listId: LIST_2, name: "Milk" }),
      op("addItem", {
        itemId: ITEM_3,
        listId: LIST_2,
        name: "Nails",
        section: "household",
      }),
    );
    const before = item(ITEM).updatedAt;
    const changed = setAutoSections(
      [
        { key: "milk", section: "dairy-eggs" },
        { key: "nails", section: "none" },
      ],
      { db },
    );
    expect(changed).toBe(2);
    expect(item(ITEM).section).toBe("dairy-eggs");
    expect(item(ITEM_2).section).toBe("dairy-eggs");
    expect(item(ITEM_3)).toMatchObject({
      section: "household",
      sectionAuto: false,
    });
    // The item does not move in the list.
    expect(item(ITEM).updatedAt).toEqual(before);
    const memo = db.select().from(nameSections).all();
    expect(memo).toContainEqual(
      expect.objectContaining({
        nameKey: "milk",
        section: "dairy-eggs",
        auto: true,
        version: version(),
      }),
    );
    // A selection of a person stays in name_sections.
    expect(memo).toContainEqual(
      expect.objectContaining({ nameKey: "nails", section: "household" }),
    );
  });

  it("gives no new seq to a deleted item, and a restore takes the section of now (#179)", () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }),
      op("deleteItem", { itemId: ITEM }),
      op("addItem", { itemId: ITEM_2, listId: LIST, name: "Milk" }),
    );
    const before = item(ITEM).seq;
    expect(
      setAutoSections([{ key: "milk", section: "dairy-eggs" }], { db }),
    ).toBe(1);
    expect(item(ITEM)).toMatchObject({ seq: before, section: null });
    expect(item(ITEM_2).section).toBe("dairy-eggs");

    unsorted = [];
    apply(op("restoreItem", { itemId: ITEM }));
    expect(item(ITEM)).toMatchObject({
      section: "dairy-eggs",
      sectionAuto: true,
      deletedAt: null,
    });
    expect(unsorted).toEqual([]);
  });

  it("keeps the section of Claude for the name when a person selected one during the request (#179)", () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Milk", notes: "2%" }),
    );
    // The request to Claude starts. Then the person selects a section.
    apply(op("updateItem", { itemId: ITEM, fields: { section: "frozen" } }));
    setAutoSections(
      [{ key: sectionKey("Milk", "2%"), section: "dairy-eggs" }],
      { db },
    );
    expect(item()).toMatchObject({ section: "frozen", sectionAuto: false });
    // Auto gives the section of Claude, not the old selection.
    apply(op("updateItem", { itemId: ITEM, fields: { section: null } }));
    expect(item()).toMatchObject({ section: "dairy-eggs", sectionAuto: true });
  });

  it("ignores a section that is not valid", () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    expect(setAutoSections([{ key: "milk", section: "nope" }], { db })).toBe(0);
    expect(loadCatalog(db).isValid("nope")).toBe(false);
  });
});

describe("the classifier", () => {
  it("reads the model and thinking from the env", () => {
    expect(configFromEnv({})).toEqual({
      model: MODELS.sonnet,
      thinking: true,
    });
    // Sonnet 5.6 cannot turn thinking off.
    expect(configFromEnv({ SECTIONS_THINKING: "off" }).thinking).toBe(true);
    expect(configFromEnv({ SECTIONS_MODEL: "haiku" }).thinking).toBe(false);
    expect(
      configFromEnv({ SECTIONS_MODEL: "haiku", SECTIONS_THINKING: "on" }),
    ).toEqual({ model: MODELS.haiku, thinking: true });
    expect(
      configFromEnv({ SECTIONS_MODEL: "haiku", SECTIONS_THINKING: "maybe" })
        .thinking,
    ).toBe(false);
    expect(configFromEnv({ SECTIONS_MODEL: "claude-haiku-5-5" }).model).toBe(
      MODELS.haiku,
    );
    expect(configFromEnv({ SECTIONS_MODEL: "gpt" }).model).toBe(MODELS.sonnet);
  });

  it("turns thinking off only on Haiku, and uses fallbacks only on Sonnet", () => {
    const sonnet = requestParams({ model: MODELS.sonnet, thinking: false });
    expect(sonnet).toMatchObject({ max_tokens: 8000, fallbacks: "default" });
    expect(sonnet).not.toHaveProperty("thinking");
    const haiku = requestParams({ model: MODELS.haiku, thinking: false });
    expect(haiku).toMatchObject({ thinking: { type: "disabled" } });
    expect(haiku).not.toHaveProperty("fallbacks");
    expect(
      requestParams({ model: MODELS.haiku, thinking: true }),
    ).not.toHaveProperty("thinking");
  });

  it("gives the sections in the order of the input", async () => {
    const { client, create } = fakeClaude(() =>
      claudeMessage({
        results: [
          { id: 1, section: null },
          { id: 0, section: "Dairy, Cheese & Eggs" },
        ],
      }),
    );
    const classify = createClassifier({
      client,
      config: { model: MODELS.haiku, thinking: false },
    })!;
    const sections = [
      ...loadCatalog(db).sections,
      { key: "baby", label: "Baby", hints: ["Diapers"] },
    ];
    const result = await classify(
      [
        { name: "Milk", list: "Whole Foods" },
        { name: "Nails", list: "Home Depot" },
        { name: "Eggs", list: "Whole Foods" },
      ],
      sections,
    );
    expect(result).toEqual(["dairy-eggs", "none", null]);
    const params = create.mock.calls[0][0] as {
      model: string;
      messages: unknown;
      system: string;
      output_config: unknown;
    };
    expect(params.model).toBe(MODELS.haiku);
    expect(JSON.stringify(params.messages)).toContain("Home Depot");
    // The sections of the call: in the prompt and in the answer keys.
    // The labels, not the keys: in the prompt and in the answer enum.
    expect(params.system).toContain("- Baby (Diapers)");
    expect(params.system).not.toContain("dairy-eggs");
    const format = JSON.stringify(params.output_config);
    expect(format).toContain('"Baby"');
    expect(format).not.toContain('"baby"');
  });

  it("gives null when the answer does not match the schema", async () => {
    // The API can stop with JSON that is complete but wrong: do not use it.
    const { client } = fakeClaude(() =>
      claudeMessage(
        { results: [{ id: 0, section: "Dairy, Cheese & Eggs" }] },
        "schema_enforcement_failed",
      ),
    );
    const classify = createClassifier({ client })!;
    expect(
      await classify(
        [{ name: "Milk", list: "Whole Foods" }],
        loadCatalog(db).sections,
      ),
    ).toBeNull();
  });

  it("gives null when the request fails", async () => {
    const { client } = fakeClaude(() => {
      throw new Error("down");
    });
    const classify = createClassifier({ client })!;
    expect(
      await classify(
        [{ name: "Milk", list: "Whole Foods" }],
        loadCatalog(db).sections,
      ),
    ).toBeNull();
  });
});

describe("the section worker", () => {
  function worker(classify: Classifier, now = () => NOW) {
    return new SectionWorker({ db, classify, now });
  }

  it("sorts new items at once, one request for one add", async () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }),
      op("addItem", { itemId: ITEM_2, listId: LIST, name: "Nails" }),
    );
    const calls: string[][] = [];
    const w = worker(async (inputs) => {
      calls.push(inputs.map((i) => i.name));
      return inputs.map((i) => (i.name === "Milk" ? "dairy-eggs" : "none"));
    });
    w.add(unsorted.flat());
    await w.idle();
    expect(calls).toEqual([["Milk", "Nails"]]);
    expect(item(ITEM).section).toBe("dairy-eggs");
    expect(item(ITEM_2).section).toBe("none");
  });

  it("tries a failed name again only after the wait", async () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    let now = NOW;
    let calls = 0;
    let answer: string | null = null;
    const w = worker(
      async (inputs) => {
        calls++;
        return answer ? inputs.map(() => answer) : null;
      },
      () => now,
    );
    w.sweep();
    await w.idle();
    expect(calls).toBe(1);
    w.sweep();
    await w.idle();
    expect(calls).toBe(1);
    now += 61_000;
    answer = "dairy-eggs";
    w.sweep();
    await w.idle();
    expect(calls).toBe(2);
    expect(item().section).toBe("dairy-eggs");
  });

  it("sorts a name again when its auto section is of an older version", async () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    setAutoSections([{ key: "milk", section: "snacks" }], { db });
    db.update(nameSections).set({ version: "old" }).run();
    const w = worker(async (inputs) => inputs.map(() => "dairy-eggs"));
    w.sweep();
    await w.idle();
    expect(item().section).toBe("dairy-eggs");
    expect(db.select().from(nameSections).get()).toMatchObject({
      version: version(),
      section: "dairy-eggs",
    });
  });

  it("does not send a name with a section to Claude", async () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Milk",
        section: "dairy-eggs",
      }),
    );
    let calls = 0;
    const w = worker(async (inputs) => {
      calls++;
      return inputs.map(() => "none");
    });
    w.sweep();
    w.add([ITEM]);
    await w.idle();
    expect(calls).toBe(0);
  });
});

describe("only an admin edits the sections (#201)", () => {
  /** Each section op, for the key "snacks". */
  const sectionOps = () => [
    op("addSection", { key: "garden", label: "Garden", hints: ["Seeds"] }),
    op("updateSection", { key: "snacks", fields: { label: "Chips & Dips" } }),
    op("deleteSection", { key: "snacks" }),
    op("restoreSection", { key: "snacks" }),
  ];

  const sectionRows = () => db.select().from(storeSections).all();

  it("applies each section op from an admin", () => {
    const [add, update, del, restore] = sectionOps();
    const results = [add, update, del, restore].map((o) => apply(o).results[0]);
    expect(results.map((r) => r.status)).toEqual([
      "applied",
      "applied",
      "applied",
      "applied",
    ]);
    expect(results.every((r) => r.status === "applied" && r.changed)).toBe(
      true,
    );
  });

  it("refuses each section op from another user, and changes nothing", () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Chips",
        section: "snacks",
      }),
    );
    const before = { sections: sectionRows(), item: item(), v: version() };
    const ops = sectionOps();
    const { results, seq } = applyOps(ALEX, "app", ops, {
      db,
      clock,
      now: () => NOW,
    });
    expect(results).toEqual(
      ops.map((o) => ({
        opId: o.opId,
        status: "rejected",
        reason: "not_admin",
      })),
    );
    expect(seq).toBeNull();
    expect(sectionRows()).toEqual(before.sections);
    expect(item()).toEqual(before.item);
    expect(version()).toBe(before.v);
    // A retry gets the same answer.
    expect(
      applyOps(ALEX, "app", [ops[0]], { db, clock, now: () => NOW }).results[0],
    ).toMatchObject({ status: "duplicate", original: { reason: "not_admin" } });
    expect(
      db
        .select()
        .from(processedOps)
        .all()
        .filter((r) => ops.some((o) => o.opId === r.opId)),
    ).toHaveLength(4);
  });

  it("refuses at once after a revoke, also through MCP", () => {
    db.delete(admins).run();
    const [add] = sectionOps();
    expect(
      applyOps(SAM, "mcp", [add], { db, clock, now: () => NOW }).results[0],
    ).toMatchObject({ status: "rejected", reason: "not_admin" });
  });

  it("lets another user still select a section for an item", () => {
    seedList();
    const { results } = applyOps(
      ALEX,
      "app",
      [
        op("addItem", {
          itemId: ITEM,
          listId: LIST,
          name: "Chips",
          section: "snacks",
        }),
        op("updateItem", { itemId: ITEM, fields: { section: "produce" } }),
      ],
      { db, clock, now: () => NOW },
    );
    expect(results.map((r) => r.status)).toEqual(["applied", "applied"]);
    expect(item()).toMatchObject({ section: "produce", sectionAuto: false });
  });
});

describe("the section ops", () => {
  function section(key: string) {
    return db
      .select()
      .from(storeSections)
      .where(eq(storeSections.key, key))
      .get();
  }

  it("adds a section, with clean hints, and no activity row", () => {
    const before = version();
    const events: unknown[] = [];
    const onSections = () => events.push(1);
    bus.on("sections", onSections);
    const [result] = apply(
      op("addSection", {
        key: "baby",
        label: "Baby",
        hints: ["Diapers", "diapers", "Baby Food"],
      }),
    ).results;
    bus.off("sections", onSections);
    expect(result).toMatchObject({ status: "applied", changed: true });
    expect(section("baby")).toMatchObject({
      label: "Baby",
      hints: ["Diapers", "Baby Food"],
      updatedBy: SAM.id,
      deletedAt: null,
    });
    expect(loadCatalog(db).isValid("baby")).toBe(true);
    expect(version()).not.toBe(before);
    expect(events).toHaveLength(1);
    expect(activityCount()).toBe(0);
  });

  it("merges an add into a live section with the same label", () => {
    const [result] = apply(
      op("addSection", { key: "produce-x1y2", label: "PRODUCE" }),
    ).results;
    expect(result).toEqual({
      opId: expect.any(String),
      status: "merged",
      into: "produce",
      changed: false,
    });
    expect(section("produce-x1y2")).toBeUndefined();
  });

  it("refuses the key of a live section with a different label", () => {
    const [result] = apply(
      op("addSection", { key: "produce", label: "Fresh Stuff" }),
    ).results;
    expect(result).toMatchObject({
      status: "rejected",
      reason: "section_exists",
    });
  });

  it("renames, refuses the label of another section, and changes the version", () => {
    const before = version();
    const [renamed, taken, same] = apply(
      op("updateSection", { key: "snacks", fields: { label: "Chips" } }),
      op("updateSection", { key: "deli", fields: { label: "chips" } }),
      op("updateSection", { key: "frozen", fields: { hints: [] } }),
    ).results;
    expect(renamed).toMatchObject({ status: "applied", changed: true });
    expect(taken).toMatchObject({ reason: "section_exists" });
    expect(same).toMatchObject({ status: "applied", changed: true });
    expect(section("snacks")?.label).toBe("Chips");
    expect(section("frozen")?.hints).toEqual([]);
    expect(version()).not.toBe(before);
    // A rename to the same label changes nothing.
    const [again] = apply(
      op("updateSection", { key: "snacks", fields: { label: "Chips" } }),
    ).results;
    expect(again).toMatchObject({ status: "applied", changed: false });
    expect(
      apply(op("updateSection", { key: "nope", fields: { label: "X" } }))
        .results[0],
    ).toMatchObject({ reason: "section_not_found" });
  });

  it("deletes a section: its items go back to Auto, also a selection", () => {
    seedList();
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Chips",
        section: "snacks",
      }),
      op("addItem", { itemId: ITEM_2, listId: LIST, name: "Pretzels" }),
      op("addItem", { itemId: ITEM_3, listId: LIST, name: "Milk" }),
    );
    setAutoSections(
      [
        { key: "pretzels", section: "snacks" },
        { key: "milk", section: "dairy-eggs" },
      ],
      { db },
    );
    const before = item(ITEM).updatedAt;
    unsorted = [];
    const { results } = apply(op("deleteSection", { key: "snacks" }));
    expect(results[0]).toMatchObject({
      status: "applied",
      changed: true,
      count: 2,
    });
    expect(section("snacks")?.deletedAt).not.toBeNull();
    expect(item(ITEM)).toMatchObject({ section: null, sectionAuto: true });
    expect(item(ITEM).updatedAt).toEqual(before);
    expect(item(ITEM_2).section).toBeNull();
    expect(item(ITEM_3).section).toBe("dairy-eggs");
    expect(unsorted.flat().sort()).toEqual([ITEM, ITEM_2].sort());
    // The rows of the section in name_sections go.
    expect(
      db
        .select()
        .from(nameSections)
        .all()
        .map((r) => r.section),
    ).not.toContain("snacks");
    expect(loadCatalog(db).isValid("snacks")).toBe(false);

    // A restore brings the section back; the items stay Auto.
    expect(
      apply(op("restoreSection", { key: "snacks" })).results[0],
    ).toMatchObject({ status: "applied", changed: true });
    expect(section("snacks")?.deletedAt).toBeNull();
    expect(item(ITEM).sectionAuto).toBe(true);
  });

  it("brings a deleted section back with an add of its key", () => {
    apply(op("deleteSection", { key: "snacks" }));
    const [result] = apply(
      op("addSection", { key: "snacks", label: "Chips", hints: ["Pretzels"] }),
    ).results;
    expect(result).toMatchObject({ status: "applied", changed: true });
    expect(section("snacks")).toMatchObject({
      label: "Chips",
      hints: ["Pretzels"],
      deletedAt: null,
    });
  });

  it("refuses a restore when a live section has the label", () => {
    apply(op("deleteSection", { key: "snacks" }));
    apply(op("addSection", { key: "snack-foods", label: "Snack Foods" }));
    expect(
      apply(op("restoreSection", { key: "snacks" })).results[0],
    ).toMatchObject({ reason: "section_exists" });
  });

  it("counts only the items that the actor can see in a delete (#179)", () => {
    seedList();
    const GIFTS = "33333333-3333-4333-8333-333333333333";
    applyOps(
      ALEX,
      "app",
      [
        op("createList", { listId: GIFTS, name: "Gifts", private: true }),
        op("addItem", {
          itemId: ITEM_2,
          listId: GIFTS,
          name: "Chips",
          section: "snacks",
        }),
      ],
      { db, clock, now: () => NOW },
    );
    seedList(LIST_2, "Old");
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Pretzels",
        section: "snacks",
      }),
      op("addItem", {
        itemId: ITEM_3,
        listId: LIST_2,
        name: "Popcorn",
        section: "snacks",
      }),
      op("deleteList", { listId: LIST_2 }),
    );
    const [result] = apply(op("deleteSection", { key: "snacks" })).results;
    // Not the item on the private list of Alex, and not the item on a
    // deleted list: the same count as list_sections.
    expect(result).toMatchObject({ status: "applied", count: 1 });
    for (const id of [ITEM, ITEM_2, ITEM_3]) {
      expect(item(id)).toMatchObject({ section: null, sectionAuto: true });
    }
  });

  it("brings a section back with an edit only if no live section has its label (#179)", () => {
    apply(op("deleteSection", { key: "snacks" }));
    apply(op("addSection", { key: "snack-foods", label: "Snack Foods" }));
    const [result] = apply(
      op("updateSection", { key: "snacks", fields: { hints: ["Chips"] } }),
    ).results;
    expect(result).toMatchObject({ reason: "section_exists" });
    expect(section("snacks")?.deletedAt).not.toBeNull();
    // An edit with a new label brings it back.
    const [renamed] = apply(
      op("updateSection", {
        key: "snacks",
        fields: { label: "Chips", hints: ["Chips"] },
      }),
    ).results;
    expect(renamed).toMatchObject({ status: "applied", changed: true });
    expect(section("snacks")).toMatchObject({
      label: "Chips",
      deletedAt: null,
    });
  });

  it("never makes two live sections with the same label (#179)", () => {
    // A fixed random sequence of section ops, with HLCs out of order (an
    // op from an offline device comes late).
    let seed = 179;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const pick = <T>(values: readonly T[]) =>
      values[Math.floor(random() * values.length)];
    const keys = ["zz-a", "zz-b", "zz-c"];
    const labels = ["Zed One", "zed one", "Zed Two"];
    for (let i = 0; i < 600; i++) {
      const key = pick(keys);
      const type = pick([
        "addSection",
        "updateSection",
        "updateSection",
        "deleteSection",
        "restoreSection",
      ] as const);
      const args =
        type === "addSection"
          ? { key, label: pick(labels), hints: [] }
          : type === "updateSection"
            ? {
                key,
                fields:
                  random() < 0.5
                    ? { hints: [pick(labels)] }
                    : { label: pick(labels) },
              }
            : { key };
      opCount++;
      const hlc = serialize({
        wall: NOW - 100_000 + i * 100 - Math.floor(random() * 1500),
        counter: i,
        node: PHONE,
      });
      apply(
        opSchema.parse({
          opId: crypto.randomUUID(),
          clientId: PHONE,
          hlc,
          type,
          args,
        }),
      );
      const live = db
        .select()
        .from(storeSections)
        .where(isNull(storeSections.deletedAt))
        .all()
        .map((row) => labelKey(row.label));
      expect(new Set(live).size, `op ${i}`).toBe(live.length);
    }
  });

  it("treats a pick of a deleted section as Auto", () => {
    seedList();
    apply(op("deleteSection", { key: "snacks" }));
    apply(
      op("addItem", {
        itemId: ITEM,
        listId: LIST,
        name: "Chips",
        section: "snacks",
      }),
    );
    expect(item()).toMatchObject({ section: null, sectionAuto: true });
  });
});

describe("the section worker and section changes", () => {
  it("sorts the auto items again for a new section, and keeps a selection", async () => {
    seedList();
    apply(
      op("addItem", { itemId: ITEM, listId: LIST, name: "Diapers" }),
      op("addItem", {
        itemId: ITEM_2,
        listId: LIST,
        name: "Wipes",
        section: "household",
      }),
    );
    setAutoSections([{ key: "diapers", section: "personal-care" }], { db });
    apply(op("addSection", { key: "baby", label: "Baby" }));
    const seen: string[][] = [];
    const w = new SectionWorker({
      db,
      now: () => NOW,
      classify: async (inputs, sections) => {
        seen.push(sections.map((s) => s.key));
        return inputs.map(() => "baby");
      },
    });
    w.sweep();
    await w.idle();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("baby");
    expect(item(ITEM).section).toBe("baby");
    expect(item(ITEM_2).section).toBe("household");
  });

  it("keeps the old version on an answer when the sections changed during the request", async () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    const w = new SectionWorker({
      db,
      now: () => NOW,
      classify: async (inputs) => {
        // A person adds a section while the request runs.
        apply(op("addSection", { key: "baby", label: "Baby" }));
        return inputs.map(() => "dairy-eggs");
      },
    });
    w.add([ITEM]);
    await w.idle();
    expect(item().section).toBe("dairy-eggs");
    const memo = db.select().from(nameSections).get()!;
    expect(memo.version).not.toBe(version());
  });

  it("asks Claude nothing when there are no sections", async () => {
    seedList();
    apply(op("addItem", { itemId: ITEM, listId: LIST, name: "Milk" }));
    db.update(storeSections)
      .set({ deletedAt: new Date(NOW) })
      .run();
    let calls = 0;
    const w = new SectionWorker({
      db,
      now: () => NOW,
      classify: async (inputs) => {
        calls++;
        return inputs.map(() => "none");
      },
    });
    w.sweep();
    w.add([ITEM]);
    await w.idle();
    expect(calls).toBe(0);
  });
});
