import { describe, expect, it } from "vitest";
import { copy } from "@/copy";
import {
  type ListProgress,
  SHOWER_DURATION_MS,
  SHOWER_FALL_MS,
  SHOWER_PER_SECOND,
  type ShowerParticle,
  createShowerParticles,
  justCompleted,
  particleAt,
  sameProgress,
  showerLifetimeMs,
  showerParticleCount,
} from "./emoji-shower";

const EMOJI = copy.list.doneEmoji;
const TOTALS = [undefined, 100, 1000, 7000];

describe("showerParticleCount", () => {
  it.each(TOTALS)("starts emoji at a constant rate (total %s ms)", (ms) => {
    const total = ms ?? SHOWER_DURATION_MS;
    expect(showerParticleCount(ms)).toBe(
      Math.max(1, Math.round((SHOWER_PER_SECOND * total) / 1000)),
    );
  });

  it("drops at least one emoji", () => {
    expect(showerParticleCount(0)).toBe(1);
  });

  it("uses the rate that it gets", () => {
    expect(showerParticleCount(3000, 20)).toBe(60);
    expect(showerParticleCount(1000, 0.5)).toBe(1);
  });
});

describe("showerLifetimeMs", () => {
  it.each(TOTALS)(
    "gives time for the last emoji to fall (total %s ms)",
    (ms) => {
      expect(showerLifetimeMs(ms)).toBe(
        (ms ?? SHOWER_DURATION_MS) + SHOWER_FALL_MS,
      );
    },
  );
});

describe("createShowerParticles", () => {
  it.each(TOTALS)(
    "makes the number of particles for the duration (total %s ms)",
    (ms) => {
      expect(createShowerParticles(EMOJI, { totalMs: ms })).toHaveLength(
        showerParticleCount(ms),
      );
    },
  );

  it.each(TOTALS)(
    "spreads the start times across the duration (total %s ms)",
    (ms) => {
      const total = ms ?? SHOWER_DURATION_MS;
      for (const value of [0, 0.999999]) {
        const particles = createShowerParticles(EMOJI, {
          totalMs: ms,
          random: () => value,
        });
        const slot = total / particles.length;
        particles.forEach((p, i) => {
          expect(p.delayMs).toBeGreaterThanOrEqual(i * slot);
          expect(p.delayMs).toBeLessThan((i + 1) * slot);
        });
      }
    },
  );

  it("stays in range at the limits of the random source", () => {
    for (const value of [0, 0.999999]) {
      for (const p of createShowerParticles(EMOJI, { random: () => value })) {
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left).toBeLessThanOrEqual(100);
        expect(p.sizeRem).toBeGreaterThanOrEqual(1.5);
        expect(p.sizeRem).toBeLessThanOrEqual(3);
        expect(Math.abs(p.drift)).toBeLessThanOrEqual(40);
        expect(Math.abs(p.spin)).toBeLessThanOrEqual(360);
        expect(EMOJI).toContain(p.emoji);
      }
    }
  });

  it("uses only the emoji that it gets", () => {
    for (const p of createShowerParticles(["🎉"], { totalMs: 15_000 })) {
      expect(p.emoji).toBe("🎉");
    }
  });

  it("uses the rate that it gets", () => {
    expect(createShowerParticles(EMOJI, { perSecond: 20 })).toHaveLength(
      showerParticleCount(SHOWER_DURATION_MS, 20),
    );
  });

  it("gives each particle its own id", () => {
    const ids = createShowerParticles(EMOJI).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("particleAt", () => {
  const p: ShowerParticle = {
    id: 0,
    emoji: "🍎",
    left: 25,
    delayMs: 500,
    sizeRem: 2,
    drift: 30,
    spin: 180,
  };
  const W = 400;
  const H = 800;

  it("is null before the fall starts and after it ends", () => {
    expect(particleAt(p, 499, W, H)).toBeNull();
    expect(particleAt(p, 500 + SHOWER_FALL_MS + 1, W, H)).toBeNull();
  });

  it("starts above the viewport, at rest, with no drift or spin", () => {
    const f = particleAt(p, 500, W, H)!;
    expect(f.x).toBeCloseTo(100);
    expect(f.y).toBeCloseTo(-80);
    expect(f.angle).toBeCloseTo(0);
  });

  it("ends below the viewport, with all its drift and spin", () => {
    const f = particleAt(p, 500 + SHOWER_FALL_MS, W, H)!;
    expect(f.x).toBeCloseTo(130);
    expect(f.y).toBeCloseTo(880);
    expect(f.angle).toBeCloseTo(Math.PI);
  });

  it("falls with a constant acceleration", () => {
    const ys = [0, 0.25, 0.5, 0.75, 1].map(
      (k) => particleAt(p, 500 + k * SHOWER_FALL_MS, W, H)!.y,
    );
    for (let i = 1; i < ys.length; i++)
      expect(ys[i]).toBeGreaterThan(ys[i - 1]);
    // Distance ∝ time²: half the time gives a quarter of the distance.
    expect(ys[2] - ys[0]).toBeCloseTo((ys[4] - ys[0]) / 4);
  });
});

const at = (total: number, checked: number, listId = "a"): ListProgress => ({
  listId,
  total,
  checked,
});

describe("justCompleted", () => {
  it("is true when a check makes the list complete", () => {
    expect(justCompleted(at(3, 2), at(3, 3))).toBe(true);
  });

  it("is true for a check of all the items", () => {
    expect(justCompleted(at(3, 0), at(3, 3))).toBe(true);
  });

  it("is false while items stay unchecked", () => {
    expect(justCompleted(at(3, 1), at(3, 2))).toBe(false);
  });

  it("is false when the list loads complete", () => {
    expect(justCompleted(null, at(3, 3))).toBe(false);
  });

  it("is false for a change to another list", () => {
    expect(justCompleted(at(3, 2, "a"), at(3, 3, "b"))).toBe(false);
  });

  it("is false when the last unchecked item goes away", () => {
    // A delete or a move to another list.
    expect(justCompleted(at(3, 2), at(2, 2))).toBe(false);
  });

  it("is false for a list that is complete already", () => {
    expect(justCompleted(at(3, 3), at(4, 4))).toBe(false);
  });

  it("is false for an empty list", () => {
    expect(justCompleted(at(1, 0), at(0, 0))).toBe(false);
    expect(justCompleted(at(0, 0), at(0, 0))).toBe(false);
  });

  it("is false for an uncheck", () => {
    expect(justCompleted(at(3, 3), at(3, 2))).toBe(false);
  });
});

describe("sameProgress", () => {
  it("compares the values, not the objects", () => {
    expect(sameProgress(at(3, 2), at(3, 2))).toBe(true);
    expect(sameProgress(null, null)).toBe(true);
    expect(sameProgress(at(3, 2), at(3, 3))).toBe(false);
    expect(sameProgress(at(3, 2, "a"), at(3, 2, "b"))).toBe(false);
    expect(sameProgress(null, at(0, 0))).toBe(false);
  });
});

describe("the emoji", () => {
  it("has emoji", () => {
    expect(EMOJI.length).toBeGreaterThan(0);
  });
});
