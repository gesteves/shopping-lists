import { describe, expect, it, vi } from "vitest";
import {
  followViewportGap,
  viewportGap,
  type ViewportEnv,
} from "./viewport-gap";

describe("viewportGap", () => {
  it("is 0 when the visual viewport is the layout viewport", () => {
    expect(viewportGap({ layoutHeight: 874, offsetTop: 0, height: 874 })).toBe(
      0,
    );
  });

  it("is 0 when the keyboard is open", () => {
    // The visual viewport is shorter, and in the layout viewport.
    expect(
      viewportGap({ layoutHeight: 874, offsetTop: 120, height: 538 }),
    ).toBe(0);
  });

  it("is 0 when the page is zoomed in", () => {
    expect(
      viewportGap({ layoutHeight: 874, offsetTop: 300, height: 437 }),
    ).toBe(0);
  });

  it("gives the part below the layout viewport (iOS 26)", () => {
    // offsetTop stays after the keyboard closes.
    expect(
      viewportGap({ layoutHeight: 874, offsetTop: 254, height: 874 }),
    ).toBe(254);
    // The layout viewport got shorter.
    expect(viewportGap({ layoutHeight: 744, offsetTop: 0, height: 812 })).toBe(
      68,
    );
  });

  it("ignores a fraction of a pixel", () => {
    expect(
      viewportGap({ layoutHeight: 874, offsetTop: 0.5, height: 874.3 }),
    ).toBe(0);
  });
});

/** A fake window with a visual viewport. Frames run when `flush` is called. */
function fakeEnv() {
  const listeners = new Map<string, Set<() => void>>();
  const on = (type: string, l: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(l);
  };
  const off = (type: string, l: () => void) => listeners.get(type)?.delete(l);
  const frames = new Map<number, () => void>();
  let next = 1;
  const vv = {
    offsetTop: 0,
    height: 874,
    addEventListener: (t: string, l: () => void) => on(`vv:${t}`, l),
    removeEventListener: (t: string, l: () => void) => off(`vv:${t}`, l),
  };
  const env = {
    innerHeight: 874,
    visualViewport: vv,
    addEventListener: (t: string, l: () => void) => on(t, l),
    removeEventListener: (t: string, l: () => void) => off(t, l),
    requestAnimationFrame: (cb: () => void) => {
      frames.set(next, cb);
      return next++;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  } as unknown as ViewportEnv;
  return {
    env,
    vv,
    fire: (type: string) => listeners.get(type)?.forEach((l) => l()),
    flush: () => {
      const all = [...frames.values()];
      frames.clear();
      all.forEach((cb) => cb());
    },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}

describe("followViewportGap", () => {
  it("gives the gap now, then each change", () => {
    const f = fakeEnv();
    const onGap = vi.fn();
    const stop = followViewportGap(onGap, f.env);
    expect(onGap).toHaveBeenCalledWith(0);

    f.vv.offsetTop = 254;
    f.fire("scroll");
    f.fire("vv:scroll");
    expect(onGap).toHaveBeenCalledTimes(1);
    f.flush();
    expect(onGap).toHaveBeenLastCalledWith(254);
    expect(onGap).toHaveBeenCalledTimes(2);

    // No call when the gap is the same.
    f.fire("vv:resize");
    f.flush();
    expect(onGap).toHaveBeenCalledTimes(2);

    f.vv.offsetTop = 0;
    f.fire("vv:resize");
    f.flush();
    expect(onGap).toHaveBeenLastCalledWith(0);
    stop();
  });

  it("removes its listeners and its frame when it stops", () => {
    const f = fakeEnv();
    const onGap = vi.fn();
    const stop = followViewportGap(onGap, f.env);
    f.fire("scroll");
    stop();
    expect(f.count()).toBe(0);
    f.vv.offsetTop = 100;
    f.flush();
    expect(onGap).toHaveBeenCalledTimes(1);
  });

  it("gives 0 without the Visual Viewport API", () => {
    const onGap = vi.fn();
    const env = { visualViewport: null } as unknown as ViewportEnv;
    followViewportGap(onGap, env)();
    expect(onGap).toHaveBeenCalledWith(0);
  });
});
