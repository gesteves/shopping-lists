"use client";

import { useEffect, useRef, useState } from "react";
import {
  type ListProgress,
  SHOWER_FALL_MS,
  type ShowerParticle,
  createShowerParticles,
  justCompleted,
  particleAt,
  sameProgress,
  showerLifetimeMs,
} from "@/client/emoji-shower";
import { usePreferences } from "@/client/preferences";
import { copy } from "@/copy";

interface Burst {
  key: number;
  particles: ShowerParticle[];
}

/**
 * The largest pixel ratio of the canvas. A higher ratio makes each frame
 * more expensive, and the emoji move too fast to show the difference.
 */
const MAX_PIXEL_RATIO = 2;

/** The space around a glyph in its sprite, so that a wide glyph is not cut. */
const SPRITE_PADDING = 1.5;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Draws the particles of a burst on `canvas`, one frame at a time, until
 * the last emoji has fallen. Gives the function that stops it.
 *
 * Each emoji is drawn as text one time only, into a sprite at the largest
 * size. Each frame then copies the sprites. A DOM element for each emoji
 * made one compositor layer for each, and the memory of 1,000 layers is too
 * much for a phone.
 */
function runShower(
  canvas: HTMLCanvasElement,
  particles: ShowerParticle[],
): () => void {
  const ctx = canvas.getContext("2d");
  if (!ctx || particles.length === 0) return () => {};

  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  const rootPx =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const { fontFamily, color } = getComputedStyle(canvas);
  const maxRem = particles.reduce((max, p) => Math.max(max, p.sizeRem), 0);
  // The sprite size, in canvas pixels.
  const glyphPx = maxRem * rootPx * ratio;
  const spritePx = Math.ceil(glyphPx * SPRITE_PADDING);

  const sprites = new Map<string, HTMLCanvasElement>();
  const sprite = (emoji: string) => {
    let s = sprites.get(emoji);
    if (!s) {
      s = document.createElement("canvas");
      s.width = spritePx;
      s.height = spritePx;
      const sctx = s.getContext("2d");
      if (sctx) {
        sctx.font = `${glyphPx}px ${fontFamily}`;
        sctx.textAlign = "center";
        sctx.textBaseline = "middle";
        // Only for a glyph with no color of its own.
        sctx.fillStyle = color;
        sctx.fillText(emoji, spritePx / 2, spritePx / 2);
      }
      sprites.set(emoji, s);
    }
    return s;
  };

  let start: number | null = null;
  // The particles are in the order of their delays, thus also of their
  // ends. Each one before `first` has fallen.
  let first = 0;
  let frame = 0;

  const draw = (now: number) => {
    start ??= now;
    const elapsed = now - start;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    // A new size also clears the canvas.
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    while (
      first < particles.length &&
      elapsed > particles[first].delayMs + SHOWER_FALL_MS
    ) {
      first++;
    }
    for (let i = first; i < particles.length; i++) {
      const p = particles[i];
      if (p.delayMs > elapsed) break;
      const f = particleAt(p, elapsed, width, height);
      if (!f) continue;
      const cos = Math.cos(f.angle) * ratio;
      const sin = Math.sin(f.angle) * ratio;
      ctx.setTransform(cos, sin, -sin, cos, f.x * ratio, f.y * ratio);
      // The size in CSS px: the sprite is for the largest emoji.
      const size = (spritePx / ratio) * (p.sizeRem / maxRem);
      ctx.drawImage(sprite(p.emoji), -size / 2, -size / 2, size, size);
    }

    if (first < particles.length) frame = requestAnimationFrame(draw);
  };

  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}

/**
 * Emoji fall over the page when a check makes the list complete (#241).
 * Only for decoration: screen readers do not read it, and taps go through.
 * `perSecond`: the emoji that start each second. 0 stops the shower. The
 * setting "Emoji shower" of the user (Settings → General) stops it too.
 */
export function EmojiShower({
  progress,
  perSecond,
}: {
  progress: ListProgress | null;
  perSecond: number;
}) {
  const [before, setBefore] = useState(progress);
  const [burst, setBurst] = useState<Burst | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // On until the preferences are known: that is the default.
  const enabled = usePreferences()?.emojiShower ?? true;

  // Find the change during the render, not in an effect: thus there is no
  // render with the old burst.
  if (!sameProgress(before, progress)) {
    setBefore(progress);
    if (
      perSecond > 0 &&
      justCompleted(before, progress) &&
      enabled &&
      !prefersReducedMotion()
    ) {
      setBurst({
        key: (burst?.key ?? 0) + 1,
        particles: createShowerParticles(copy.list.doneEmoji, { perSecond }),
      });
    }
  }

  useEffect(() => {
    if (!burst) return;
    const stop = canvas.current
      ? runShower(canvas.current, burst.particles)
      : () => {};
    const timer = setTimeout(() => setBurst(null), showerLifetimeMs());
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [burst]);

  if (!burst) return null;

  return (
    <canvas
      key={burst.key}
      ref={canvas}
      aria-hidden="true"
      data-testid="emoji-shower"
      data-particles={burst.particles.length}
      className="emoji-shower pointer-events-none fixed inset-0 z-50 h-full w-full"
    />
  );
}
