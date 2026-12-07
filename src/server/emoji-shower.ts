// The rate of the emoji shower (#241) from the env. The shower runs in the
// browser: the list page reads this value at request time and gives it to
// the client. Thus `fly secrets set` changes it with no new build.
import "server-only";
import { SHOWER_PER_SECOND } from "@/client/emoji-shower";
import { log } from "@/server/log";

/**
 * The emoji that start to fall each second, from EMOJI_SHOWER_PER_SECOND:
 * a number, 0 or more. 0 stops the shower. Empty or not set gives null
 * (use the default). A bad value gives undefined.
 */
export function parseShowerRate(
  value: string | undefined,
): number | null | undefined {
  if (value === undefined || value.trim() === "") return null;
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 0 ? rate : undefined;
}

let warned = false;

/**
 * The rate for the page. A bad value gives SHOWER_PER_SECOND and one
 * warning for each start of the server.
 */
export function showerRateFromEnv(
  value = process.env.EMOJI_SHOWER_PER_SECOND,
): number {
  const rate = parseShowerRate(value);
  if (rate === undefined && !warned) {
    warned = true;
    log.warn("boot", "bad EMOJI_SHOWER_PER_SECOND", {
      count: SHOWER_PER_SECOND,
    });
  }
  return rate ?? SHOWER_PER_SECOND;
}
