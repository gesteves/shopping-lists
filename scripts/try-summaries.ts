// Prints the Claude notification text for eight sample bursts (#17, #89)
// and the summary for two sample lists, for a manual check. Needs
// ANTHROPIC_API_KEY. Each run makes ten small API calls.
//   ANTHROPIC_API_KEY=… npm run try:summaries
import { copy } from "../src/copy";
import { createSummarizer } from "../src/server/notify/summarize";
import {
  createListSummarizer,
  type SummaryItem,
} from "../src/server/summary/summarize";
import type { ActivityEvent } from "../src/server/notify/types";

let id = 0;
function ev(
  type: ActivityEvent["type"],
  snapshot: ActivityEvent["snapshot"],
  via: ActivityEvent["via"] = "app",
): ActivityEvent {
  id++;
  return {
    id,
    actorId: "sample",
    via,
    type,
    listId: snapshot.listName,
    itemId: `item-${id}`,
    snapshot,
    at: Date.now(),
  };
}

const wf = "Whole Foods";
const dinner = [
  ev("createList", { listName: "Taco night" }, "mcp"),
  ...["Tortillas", "Avocados", "Limes", "Cilantro"].map((item) =>
    ev("addItem", { listName: "Taco night", itemName: item }, "mcp"),
  ),
];

/** `withAi`: the inbox text of a change through MCP (#216). */
const bursts: {
  name: string;
  events: ActivityEvent[];
  actor?: string;
  withAi?: boolean;
}[] = [
  {
    name: "One add",
    events: [ev("addItem", { listName: wf, itemName: "Eggs" })],
  },
  {
    name: "An add and a check on one list",
    events: [
      ev("addItem", { listName: wf, itemName: "Eggs" }),
      ev("check", { listName: wf, itemName: "Milk" }),
    ],
  },
  {
    name: "Adds to two lists",
    events: [
      ev("addItem", { listName: wf, itemName: "Eggs" }),
      ev("addItem", { listName: "Smith’s", itemName: "Milk" }),
    ],
  },
  {
    name: "New notes",
    events: [
      ev("updateItem", { listName: wf, itemName: "Eggs", fields: ["notes"] }),
    ],
  },
  {
    name: "Many adds to one list",
    events: ["Milk", "Eggs", "Bread", "Spinach", "Lemons", "Olive oil"].map(
      (item) => ev("addItem", { listName: wf, itemName: item }),
    ),
  },
  {
    name: "Shopping in two stores",
    events: [
      ...["Milk", "Eggs", "Bread"].map((item) =>
        ev("check", { listName: wf, itemName: item }),
      ),
      ev("check", { listName: "Target", itemName: "Paper towels" }),
      ev("clearChecked", { listName: "Target", count: 4 }),
    ],
  },
  {
    name: "Dinner with AI, inbox of the other person",
    events: dinner,
    withAi: true,
  },
  {
    name: "Dinner with AI, inbox of the actor",
    events: dinner,
    actor: copy.people.you,
    withAi: true,
  },
];

const one = (name: string, quantity = 1): SummaryItem => ({ name, quantity });
const lists: { name: string; items: SummaryItem[] }[] = [
  {
    name: "Whole Foods",
    items: [
      one("Milk"),
      one("Eggs", 12),
      one("Spinach"),
      one("Lemons", 3),
      one("Olive oil"),
      one("Sourdough"),
      one("Greek yogurt", 2),
    ],
  },
  {
    name: "Target",
    items: [
      one("Paper towels"),
      one("Dish soap"),
      one("Birthday card"),
      one("AA batteries"),
    ],
  },
];

async function main() {
  const summarize = createSummarizer();
  for (const burst of bursts) {
    const text = await summarize(
      burst.events,
      burst.actor ?? "Sam",
      burst.withAi,
    );
    console.log(`${burst.name}:\n  ${text}`);
  }
  const summarizeList = createListSummarizer();
  if (!summarizeList) return;
  for (const list of lists) {
    console.log(
      `List “${list.name}”:\n  ${await summarizeList(list.name, list.items)}`,
    );
  }
}

void main();
