// The tests never call Claude: each guard is in place. See "Claude in
// tests" in CLAUDE.md.
import { createServer } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import playwrightConfig from "../../playwright.config";
import { e2eDatabasePath, serverEnv, startServer } from "../../e2e/server";
import { createSummarizer } from "@/server/notify/summarize";
import { createListSummarizer } from "@/server/summary/summarize";
import { isAnthropicHost } from "./no-claude";

describe("no Claude in the unit tests", () => {
  it("has no API key, also when the shell has one", () => {
    expect(process.env.ANTHROPIC_API_KEY).toBe("");
    expect(createListSummarizer()).toBeNull();
  });

  it("gives the fallback text and makes no request without a client", async () => {
    const summarize = createSummarizer();
    const event = {
      id: 1,
      actorId: "u",
      via: "app" as const,
      agent: null,
      type: "addItem" as const,
      listId: "l",
      itemId: "i",
      snapshot: { listName: "Oasis", itemName: "Milk" },
      at: 0,
      ownerOnly: false,
    };
    expect(await summarize([event], "Sam")).toBe(
      "Sam added “Milk” to the “Oasis” list.",
    );
  });

  it("stops each request to an Anthropic host", async () => {
    expect(isAnthropicHost("api.anthropic.com")).toBe(true);
    expect(isAnthropicHost("anthropic.com")).toBe(true);
    expect(isAnthropicHost("notanthropic.com")).toBe(false);
    await expect(
      fetch("https://api.anthropic.com/v1/messages", { method: "POST" }),
    ).rejects.toThrow(/must not call Claude/);
    // Also through the SDK, with a key.
    const client = new Anthropic({ apiKey: "test-key", maxRetries: 0 });
    await expect(
      client.messages.create({
        model: "claude-haiku-5-5",
        max_tokens: 1,
        messages: [{ role: "user", content: "hi" }],
      }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: expect.stringMatching(/must not call Claude/),
      }),
    });
  });
});

describe("no Claude in the e2e tests", () => {
  // Each worker starts its own server (e2e/fixtures.ts, #174).
  it("starts each server with an empty key, also when the shell has one", () => {
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-ant-shell-key";
    try {
      expect(serverEnv(3100, e2eDatabasePath(0)).ANTHROPIC_API_KEY).toBe("");
    } finally {
      process.env.ANTHROPIC_API_KEY = before;
    }
  });

  it("has no Playwright web server", () => {
    expect(playwrightConfig.webServer).toBeUndefined();
  });

  it("never uses a server that is already on the port", async () => {
    const busy = createServer();
    await new Promise<void>((resolve) => busy.listen(0, "localhost", resolve));
    const { port } = busy.address() as { port: number };
    try {
      await expect(startServer(port, e2eDatabasePath(99))).rejects.toThrow(
        /in use/,
      );
    } finally {
      busy.close();
    }
  });
});
