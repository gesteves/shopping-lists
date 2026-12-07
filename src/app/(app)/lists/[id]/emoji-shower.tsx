"use client";

import { type CSSProperties, useEffect, useState } from "react";
import {
  type ListProgress,
  SHOWER_FALL_MS,
  type ShowerParticle,
  createShowerParticles,
  justCompleted,
  sameProgress,
  showerLifetimeMs,
} from "@/client/emoji-shower";
import { copy } from "@/copy";

interface Burst {
  key: number;
  particles: ShowerParticle[];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Emoji fall over the page when a check makes the list complete (#241).
 * Only for decoration: screen readers do not read it, and taps go through.
 * `perSecond`: the emoji that start each second. 0 stops the shower.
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

  // Find the change during the render, not in an effect: thus there is no
  // render with the old burst.
  if (!sameProgress(before, progress)) {
    setBefore(progress);
    if (
      perSecond > 0 &&
      justCompleted(before, progress) &&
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
    const timer = setTimeout(() => setBurst(null), showerLifetimeMs());
    return () => clearTimeout(timer);
  }, [burst]);

  if (!burst) return null;

  return (
    <div
      key={burst.key}
      aria-hidden="true"
      data-testid="emoji-shower"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {burst.particles.map((p) => (
        <span
          key={p.id}
          className="emoji-shower-particle"
          style={
            {
              left: `${p.left}%`,
              fontSize: `${p.sizeRem}rem`,
              animationDelay: `${p.delayMs}ms`,
              animationDuration: `${SHOWER_FALL_MS}ms`,
              "--drift": `${p.drift}px`,
              "--spin": `${p.spin}deg`,
            } as CSSProperties
          }
        >
          {p.emoji}
        </span>
      ))}
    </div>
  );
}
