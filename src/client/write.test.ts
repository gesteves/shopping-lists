// The helper for the writes of the app (#184). mutate and reportError are
// fakes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { copy } from "@/copy";
import type { OpRequest } from "./sync";
import { dismissToast, toastStore } from "./toasts";
import { write } from "./write";

const mutate = vi.fn(async (request: OpRequest) => request);
const report = vi.fn();
vi.mock("./sync", () => ({ mutate: (r: OpRequest) => mutate(r) }));
vi.mock("./report", () => ({
  reportError: (...args: unknown[]) => report(...args),
}));

const ITEM = "c0ffee00-1234-4abc-9def-0123456789ab";
const check: OpRequest = { type: "check", args: { itemId: ITEM } };
const uncheck: OpRequest = { type: "uncheck", args: { itemId: ITEM } };

const messages = () => toastStore.getSnapshot().map((t) => t.message);

beforeEach(() => {
  mutate.mockReset().mockImplementation(async (request) => request);
  report.mockReset();
  for (const toast of toastStore.getSnapshot()) dismissToast(toast.id);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("write", () => {
  it("does each op in order, and gives true", async () => {
    expect(await write([check, uncheck])).toBe(true);
    expect(mutate.mock.calls.map(([r]) => r.type)).toEqual([
      "check",
      "uncheck",
    ]);
    expect(messages()).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });

  it("shows a toast and reports a failed write (#184)", async () => {
    const error = new Error("QuotaExceededError");
    mutate.mockRejectedValueOnce(error);
    expect(await write([check, uncheck])).toBe(false);
    // The other ops stop.
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual([copy.toasts.writeFailed]);
    expect(report).toHaveBeenCalledWith("write", error);
  });

  it("takes one op, and a message of its own", async () => {
    mutate.mockRejectedValueOnce(new Error("no"));
    expect(
      await write(check, { area: "add", message: copy.addBar.failed("Milk") }),
    ).toBe(false);
    expect(messages()).toEqual([copy.addBar.failed("Milk")]);
    expect(report).toHaveBeenCalledWith("add", expect.any(Error));
  });
});
