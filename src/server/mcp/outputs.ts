// The stored outputs of MCP write calls (#178). See "Tools" in docs/PLAN.md.
//
// A call with an idempotency_key keeps its output. A retry with the same key
// and the same arguments gets that output again, unchanged, before any
// lookup: the first call can delete or move the things that the lookup
// finds.
//
// Privacy: the output has names, notes, and URLs, as the other tables do.
// No log line has an output.
//
// This is a write-path exception (CLAUDE.md): keepOutput() writes directly,
// not through applyOps. It writes in the transaction of the tool call.
import "server-only";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { mcpOutputs } from "@/db/schema";

/** The output of the first call, or null if there is none. */
export function readOutput(
  db: Db,
  userId: string,
  callId: string,
): Record<string, unknown> | null {
  const row = db
    .select({ output: mcpOutputs.output })
    .from(mcpOutputs)
    .where(and(eq(mcpOutputs.callId, callId), eq(mcpOutputs.userId, userId)))
    .get();
  return (row?.output as Record<string, unknown> | undefined) ?? null;
}

/** Keeps the output of the call. Call it in the transaction of the call. */
export function keepOutput(
  db: Db,
  userId: string,
  callId: string,
  output: Record<string, unknown>,
): void {
  db.insert(mcpOutputs).values({ callId, userId, output }).run();
}
