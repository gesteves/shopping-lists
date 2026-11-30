// Text for the UI: relative times and "who changed it" lines. The words
// are in the dictionary (src/copy).
import { copy, locale } from "@/copy";
import { daysLeft } from "@/shared/expiry";
import type { ItemRecord, UserRecord } from "@/shared/sync";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * "just now", "5 min. ago", "3 hr. ago", "yesterday", "3 days ago", or a
 * date. Hours are for the same local calendar day. "Yesterday" and the days
 * count local calendar days, not 24-hour periods (#184).
 */
export function relativeTime(at: number, now: number = Date.now()): string {
  const diff = now - at;
  if (diff < MINUTE) return copy.time.justNow;
  const rtf = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "short",
  });
  if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), "minute");
  // The calendar days from the day of `at` to today.
  const days = daysLeft(now, at);
  if (days === 0) return rtf.format(-Math.floor(diff / HOUR), "hour");
  if (days < 7) return rtf.format(-days, "day");
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year:
      new Date(at).getFullYear() === new Date(now).getFullYear()
        ? undefined
        : "numeric",
  }).format(at);
}

/**
 * The time of an inbox entry (#214): "Today at 5:20 PM", "Yesterday at
 * 9:23 AM", "Nov 27 at 4:07 PM", or with the year for another year. The
 * days are local calendar days. A time after `now` (a slow device clock)
 * is today.
 */
export function inboxTime(at: number, now: number = Date.now()): string {
  const time = new Intl.DateTimeFormat(locale, {
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  const days = daysLeft(now, at);
  if (days <= 0) return copy.time.todayAt(time);
  if (days === 1) return copy.time.yesterdayAt(time);
  const date = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    year:
      new Date(at).getFullYear() === new Date(now).getFullYear()
        ? undefined
        : "numeric",
  }).format(at);
  return copy.time.dateAt(date, time);
}

function personName(users: Map<string, UserRecord>, id: string): string {
  return users.get(id)?.name ?? copy.people.someone;
}

/**
 * The metadata lines of an item: "Added by Sam · 5 min. ago", and
 * "Updated by Alex (via Claude) · just now" if it changed after the add.
 */
export function itemHistory(
  item: ItemRecord,
  users: Map<string, UserRecord>,
  now: number = Date.now(),
): string[] {
  const lines = [
    copy.item.added(
      personName(users, item.createdBy),
      relativeTime(item.createdAt, now),
    ),
  ];
  if (item.updatedAt !== item.createdAt || item.updatedVia === "mcp") {
    const name = personName(users, item.updatedBy);
    lines.push(
      copy.item.updated(
        item.updatedVia === "mcp" ? copy.people.viaClaude(name) : name,
        relativeTime(item.updatedAt, now),
      ),
    );
  }
  return lines;
}

/**
 * The initial of a name for an avatar: the first grapheme, in capitals. A
 * slice of the string can cut an emoji or a letter with an accent in two.
 */
export function initials(name: string): string {
  const first = new Intl.Segmenter(locale, { granularity: "grapheme" })
    .segment(name.trim())
    [Symbol.iterator]()
    .next().value?.segment;
  return (first ?? "").toLocaleUpperCase(locale);
}
