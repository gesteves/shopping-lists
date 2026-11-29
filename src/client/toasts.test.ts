import { beforeEach, describe, expect, it, vi } from "vitest";
import { dismissToast, runToastAction, showToast, toastStore } from "./toasts";

beforeEach(() => {
  for (const toast of toastStore.getSnapshot()) dismissToast(toast.id);
});

const messages = () => toastStore.getSnapshot().map((t) => t.message);

describe("showToast", () => {
  it("keeps only the last three toasts", () => {
    for (const message of ["a", "b", "c", "d"]) showToast({ message });
    expect(messages()).toEqual(["b", "c", "d"]);
  });

  it("keeps a toast with no time limit (#184)", () => {
    showToast({ message: "new version", duration: 0 });
    for (const message of ["a", "b", "c"]) showToast({ message });
    expect(messages()).toContain("new version");
    expect(messages()).toHaveLength(3);
    expect(messages()).toEqual(["new version", "b", "c"]);
  });
});

describe("runToastAction", () => {
  it("runs the action one time on a double tap (#184)", () => {
    const run = vi.fn();
    const id = showToast({
      message: "deleted",
      action: { label: "Undo", run },
    });
    expect(runToastAction(id, run)).toBe(true);
    expect(runToastAction(id, run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual([]);
  });

  it("runs one action of a toast with many actions", () => {
    const move = vi.fn();
    const copy = vi.fn();
    const id = showToast({
      message: "out of stock",
      actions: [
        { label: "Move", run: move },
        { label: "Copy", run: copy },
      ],
    });
    runToastAction(id, move);
    runToastAction(id, copy);
    expect(move).toHaveBeenCalledTimes(1);
    expect(copy).not.toHaveBeenCalled();
  });
});
