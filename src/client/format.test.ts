import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ItemRecord, UserRecord } from "@/shared/sync";
import { inboxTime, initials, itemHistory, relativeTime } from "./format";

describe("initials", () => {
  it("gives the first grapheme in capitals", () => {
    expect(initials("emily")).toBe("E");
    expect(initials(" Émile")).toBe("É");
    // A flag and a family emoji have more than one code point.
    expect(initials("🇦🇷 Guille")).toBe("🇦🇷");
    expect(initials("👨‍👩‍👧 Home")).toBe("👨‍👩‍👧");
    // "e" and a combining accent are one grapheme.
    expect(initials("e\u0301lise")).toBe("E\u0301");
    expect(initials("")).toBe("");
  });
});

// Relative times count local calendar days: they depend on the time zone.
// Fix it for this file, thus the host zone (UTC in CI) does not matter.
// Make each local time in a test, not when the file loads: the zone
// changes in beforeAll.
const previousTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/Denver";
});
afterAll(() => {
  if (previousTz === undefined) delete process.env.TZ;
  else process.env.TZ = previousTz;
});

const NOW = Date.UTC(2026, 10, 26, 18, 0, 0);
const MIN = 60_000;

describe("inboxTime (#214)", () => {
  const local = (y: number, m: number, d: number, h: number, min = 0) =>
    new Date(y, m, d, h, min).getTime();

  it("counts local calendar days", () => {
    // Tuesday 2026-12-08 at 08:00.
    const now = local(2026, 11, 8, 8);
    expect(inboxTime(local(2026, 11, 8, 0, 5), now)).toBe("Today at 12:05 AM");
    // A slow device clock: the entry is "later" than now.
    expect(inboxTime(now + 60_000, now)).toBe("Today at 8:01 AM");
    // Monday 23:59 is 8 hours ago, but on the day before.
    expect(inboxTime(local(2026, 11, 7, 23, 59), now)).toBe(
      "Yesterday at 11:59 PM",
    );
    expect(inboxTime(local(2026, 11, 6, 16, 7), now)).toBe("Dec 6 at 4:07 PM");
    expect(inboxTime(local(2025, 11, 31, 9, 23), now)).toBe(
      "Dec 31, 2025 at 9:23 AM",
    );
  });
});

describe("relativeTime", () => {
  it("gives short relative times", () => {
    expect(relativeTime(NOW - 10_000, NOW)).toBe("just now");
    expect(relativeTime(NOW - 5 * MIN, NOW)).toBe("5 min. ago");
    expect(relativeTime(NOW - 3 * 60 * MIN, NOW)).toBe("3 hr. ago");
    expect(relativeTime(NOW - 26 * 60 * MIN, NOW)).toBe("yesterday");
    expect(relativeTime(NOW - 3 * 24 * 60 * MIN, NOW)).toBe("3 days ago");
  });

  describe("in local calendar days (#184)", () => {
    const local = (d: number, h: number, min = 0) =>
      new Date(2026, 11, d, h, min).getTime();
    // Tuesday 2026-12-08 at 08:00.
    // A function: the zone is set in beforeAll, after this code runs.
    const tuesday = () => local(8, 8);

    it("gives hours for the same calendar day only", () => {
      expect(relativeTime(local(8, 0, 30), tuesday())).toBe("7 hr. ago");
      // Monday 09:00 is 23 hours ago, but on the day before.
      expect(relativeTime(local(7, 9), tuesday())).toBe("yesterday");
    });

    it("gives yesterday for the calendar day before today", () => {
      expect(relativeTime(local(7, 0, 1), tuesday())).toBe("yesterday");
      // Sunday 23:00 is 33 hours ago, but two days before.
      expect(relativeTime(local(6, 23), tuesday())).toBe("2 days ago");
    });

    it("gives minutes across midnight", () => {
      expect(relativeTime(local(7, 23, 50), local(8, 0, 10))).toBe(
        "20 min. ago",
      );
    });

    it("counts days, not 24-hour periods, up to a week", () => {
      expect(relativeTime(local(2, 9), tuesday())).toBe("6 days ago");
      expect(relativeTime(local(1, 23), tuesday())).toBe("Dec 1");
    });

    it("is right across a DST change", () => {
      // DST ends on 2026-11-01 in this zone: that day has 25 hours.
      expect(
        relativeTime(
          new Date(2026, 9, 31, 23).getTime(),
          new Date(2026, 10, 2, 0, 30).getTime(),
        ),
      ).toBe("2 days ago");
    });
  });

  it("gives a date after a week", () => {
    expect(relativeTime(Date.UTC(2026, 9, 1, 12), NOW)).toBe("Oct 1");
    expect(relativeTime(Date.UTC(2025, 9, 1, 12), NOW)).toBe("Oct 1, 2025");
  });
});

describe("itemHistory", () => {
  const users = new Map<string, UserRecord>([
    ["s", { id: "s", name: "Sam", image: null }],
    ["a", { id: "a", name: "Alex", image: null }],
  ]);
  const item = {
    createdBy: "s",
    createdAt: NOW - 5 * MIN,
    updatedBy: "s",
    updatedAt: NOW - 5 * MIN,
    updatedVia: "app",
  } as ItemRecord;

  it("gives only the add when there is no later change", () => {
    expect(itemHistory(item, users, NOW)).toEqual([
      "Added by Sam · 5 min. ago",
    ]);
  });

  it("names the MCP client of an add, in one line (#222)", () => {
    expect(
      itemHistory(
        { ...item, updatedVia: "mcp", updatedAgent: "claude" },
        users,
        NOW,
      ),
    ).toEqual(["Added by Sam using Claude · 5 min. ago"]);
  });

  it("says AI for an MCP change with no known client", () => {
    expect(itemHistory({ ...item, updatedVia: "mcp" }, users, NOW)).toEqual([
      "Added by Sam using AI · 5 min. ago",
    ]);
  });

  it("names the MCP client of a later change", () => {
    expect(
      itemHistory(
        {
          ...item,
          updatedBy: "a",
          updatedAt: NOW - 1000,
          updatedVia: "mcp",
          updatedAgent: "chatgpt",
        },
        users,
        NOW,
      ),
    ).toEqual([
      "Added by Sam · 5 min. ago",
      "Updated by Alex using ChatGPT · just now",
    ]);
  });

  it("gives only the name for a later change in the app", () => {
    expect(
      itemHistory(
        { ...item, updatedBy: "a", updatedAt: NOW - 1000 },
        users,
        NOW,
      ),
    ).toEqual(["Added by Sam · 5 min. ago", "Updated by Alex · just now"]);
  });

  it("says Someone for a user that is not known", () => {
    expect(itemHistory({ ...item, createdBy: "x" }, users, NOW)[0]).toMatch(
      /^Added by Someone/,
    );
  });
});
