// The emoji shower when the last item of a list is checked off (#241). It
// is the same as the shower of the outage tracker.

/** The time in which new emoji start to fall. */
export const SHOWER_DURATION_MS = 3000;

/**
 * The time of the fall of one emoji, from -10vh to 110vh. The emoji starts
 * at rest and its speed increases at a constant rate, as with gravity:
 * 2 × 120vh / (2 s)² = 60vh/s².
 */
export const SHOWER_FALL_MS = 2000;

/**
 * The default number of emoji that start to fall each second. The server
 * env var EMOJI_SHOWER_PER_SECOND changes it (`src/server/emoji-shower.ts`).
 */
export const SHOWER_PER_SECOND = 100;

export interface ShowerParticle {
  id: number;
  emoji: string;
  /** The horizontal start position, in percent of the viewport width. */
  left: number;
  /** The time from the start of the shower to the start of the fall. */
  delayMs: number;
  sizeRem: number;
  /** The sideways movement during the fall, in px. */
  drift: number;
  /** The rotation during the fall, in degrees. */
  spin: number;
}

/** The number of emoji in a shower of `totalMs`. */
export function showerParticleCount(
  totalMs: number = SHOWER_DURATION_MS,
  perSecond: number = SHOWER_PER_SECOND,
): number {
  return Math.max(1, Math.round((perSecond * totalMs) / 1000));
}

/**
 * The time that a shower of `totalMs` stays on the screen: emoji start to
 * fall until `totalMs`, then the last emoji falls.
 */
export function showerLifetimeMs(totalMs: number = SHOWER_DURATION_MS): number {
  return totalMs + SHOWER_FALL_MS;
}

const between = (random: () => number, min: number, max: number) =>
  min + random() * (max - min);

export interface ShowerOptions {
  /** Default: SHOWER_DURATION_MS. */
  totalMs?: number;
  /** Default: SHOWER_PER_SECOND. */
  perSecond?: number;
  /** Default: Math.random. */
  random?: () => number;
}

export function createShowerParticles(
  emoji: readonly string[],
  {
    totalMs = SHOWER_DURATION_MS,
    perSecond = SHOWER_PER_SECOND,
    random = Math.random,
  }: ShowerOptions = {},
): ShowerParticle[] {
  const count = showerParticleCount(totalMs, perSecond);
  // One emoji at a random time in each equal slot of the duration. Thus
  // the rate stays constant, with no gaps and no groups.
  const slotMs = totalMs / count;
  return Array.from({ length: count }, (_, id) => ({
    id,
    emoji:
      emoji[Math.min(emoji.length - 1, Math.floor(random() * emoji.length))],
    left: between(random, 0, 100),
    delayMs: (id + random()) * slotMs,
    sizeRem: between(random, 1.5, 3),
    drift: between(random, -40, 40),
    spin: between(random, -360, 360),
  }));
}

/** The place of one emoji in one frame. */
export interface ParticleFrame {
  /** The center, in px from the top left of the viewport. */
  x: number;
  y: number;
  /** The rotation, in radians. */
  angle: number;
}

/**
 * The place of `p` at `elapsedMs` from the start of the shower, in a
 * viewport of `width` × `height` px. Null before its fall starts and after
 * it ends. The fall goes from -10% to 110% of the height with a constant
 * acceleration from rest (distance ∝ time²), and the drift uses the same
 * curve. The spin has a constant speed.
 */
export function particleAt(
  p: ShowerParticle,
  elapsedMs: number,
  width: number,
  height: number,
): ParticleFrame | null {
  const k = (elapsedMs - p.delayMs) / SHOWER_FALL_MS;
  if (k < 0 || k > 1) return null;
  const fall = k * k;
  return {
    x: (p.left / 100) * width + p.drift * fall,
    y: (-0.1 + 1.2 * fall) * height,
    angle: ((p.spin * k) / 180) * Math.PI,
  };
}

/** The item counts of the open list. */
export interface ListProgress {
  listId: string;
  total: number;
  checked: number;
}

export function sameProgress(
  a: ListProgress | null,
  b: ListProgress | null,
): boolean {
  return (
    a === b ||
    (a !== null &&
      b !== null &&
      a.listId === b.listId &&
      a.total === b.total &&
      a.checked === b.checked)
  );
}

/**
 * True when a check made the list complete: before, the same list had
 * unchecked items; now it has items, all of them checked, and more checked
 * items than before. A list that loads complete, a change to another list,
 * and a delete or a move of the last unchecked item do not count.
 */
export function justCompleted(
  before: ListProgress | null,
  now: ListProgress | null,
): boolean {
  if (!before || !now || before.listId !== now.listId) return false;
  return (
    before.checked < before.total &&
    now.total > 0 &&
    now.checked === now.total &&
    now.checked > before.checked
  );
}
