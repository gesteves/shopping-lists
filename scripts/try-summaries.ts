// Prints the Claude push text for eight sample bursts (#17, #89) and the
// summary for three sample lists, for a manual check. A burst through MCP
// gives two texts (#222): for the other person ("… using Claude.") and for
// the actor ("Claude … for you."). Needs ANTHROPIC_API_KEY. Each run makes
// thirteen small API calls. It reads .env.local if it exists (#231), and
// stops if there is no key: without a key, the summarizers give their
// fallback text, which can look like a bad prompt.
//   npm run try:summaries
import { copy } from "../src/copy";
import { createSummarizer } from "../src/server/notify/summarize";
import { withSuffix } from "../src/server/notify/templates";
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
    agent: via === "mcp" ? "claude" : null,
    type,
    listId: snapshot.listName,
    itemId: `item-${id}`,
    snapshot,
    at: Date.now(),
    ownerOnly: false,
  };
}

const wf = "Whole Foods";
const bursts: { name: string; events: ActivityEvent[] }[] = [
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
    name: "One check through MCP",
    events: [
      ev("check", { listName: "Target", itemName: "Paper towels" }, "mcp"),
    ],
  },
  {
    name: "Dinner through MCP",
    events: [
      ev("createList", { listName: "Taco night" }, "mcp"),
      ...["Tortillas", "Avocados", "Limes", "Cilantro"].map((item) =>
        ev("addItem", { listName: "Taco night", itemName: item }, "mcp"),
      ),
    ],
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
  {
    // Many kinds of items: the summary must put some in groups (#232).
    name: "Party",
    items: [
      one("Tortilla chips", 3),
      one("Salsa", 2),
      one("Limes", 6),
      one("Avocados", 4),
      one("Cilantro"),
      one("Sparkling water", 2),
      one("Lemonade"),
      one("Paper plates"),
      one("Napkins"),
      one("Ice", 2),
      one("Birthday candles"),
      one("Cake"),
    ],
  },
];

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error(
      "ANTHROPIC_API_KEY is not set. Add it to .env.local or to the environment.",
    );
    process.exitCode = 1;
    return;
  }
  const summarize = createSummarizer();
  const claude = copy.agents.claude;
  for (const burst of bursts) {
    if (burst.events[0].via !== "mcp") {
      console.log(`${burst.name}:\n  ${await summarize(burst.events, "Sam")}`);
      continue;
    }
    // The two texts of the notifier for an MCP burst (#222).
    const using = copy.push.suffix.using(claude);
    const other = withSuffix(
      await summarize(burst.events, "Sam", using),
      using,
    );
    const self = withSuffix(
      await summarize(burst.events, claude, copy.push.suffix.forYou),
      copy.push.suffix.forYou,
    );
    console.log(`${burst.name}:\n  Other: ${other}\n  Actor: ${self}`);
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
