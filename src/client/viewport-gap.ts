/**
 * The part of the visual viewport that is below the layout viewport, in CSS
 * px. Sticky and fixed elements use the layout viewport.
 *
 * Normally it is 0: the visual viewport is in the layout viewport. iOS 26
 * (also in the installed app) can keep `visualViewport.offsetTop` after the
 * keyboard closes. The layout viewport then stays above the screen, and a
 * bar with `bottom: 0` stops part of the way up the screen.
 */
export function viewportGap(v: {
  layoutHeight: number;
  offsetTop: number;
  height: number;
}): number {
  const below = v.offsetTop + v.height - v.layoutHeight;
  // Ignore the rounding of fractional sizes.
  return below > 1 ? Math.round(below) : 0;
}

/** The parts of `window` that `followViewportGap` uses. */
export type ViewportEnv = Pick<
  Window,
  | "innerHeight"
  | "visualViewport"
  | "addEventListener"
  | "removeEventListener"
  | "requestAnimationFrame"
  | "cancelAnimationFrame"
>;

/**
 * Calls `onGap` with the gap now, and again each time that it changes (a
 * resize or a scroll of the visual viewport, or a scroll of the page).
 * Gives the function that stops it. Without the Visual Viewport API, the
 * gap is always 0.
 */
export function followViewportGap(
  onGap: (gap: number) => void,
  env: ViewportEnv = window,
): () => void {
  const vv = env.visualViewport;
  if (!vv) {
    onGap(0);
    return () => {};
  }
  let last = -1;
  let frame = 0;
  const measure = () => {
    frame = 0;
    const gap = viewportGap({
      layoutHeight: env.innerHeight,
      offsetTop: vv.offsetTop,
      height: vv.height,
    });
    if (gap !== last) {
      last = gap;
      onGap(gap);
    }
  };
  // One measure for each frame at most.
  const schedule = () => {
    if (frame === 0) frame = env.requestAnimationFrame(measure);
  };
  measure();
  vv.addEventListener("resize", schedule);
  vv.addEventListener("scroll", schedule);
  env.addEventListener("scroll", schedule, { passive: true });
  env.addEventListener("resize", schedule);
  return () => {
    if (frame !== 0) env.cancelAnimationFrame(frame);
    vv.removeEventListener("resize", schedule);
    vv.removeEventListener("scroll", schedule);
    env.removeEventListener("scroll", schedule);
    env.removeEventListener("resize", schedule);
  };
}
