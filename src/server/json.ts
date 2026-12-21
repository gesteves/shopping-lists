// Read a JSON request body for an API route (#100). It requires
// `application/json`, limits the size, and parses the body with a schema.
// Use a z.strictObject schema: then a body with unknown keys gets 400.
import "server-only";
import type { z } from "zod";
import { log } from "./log";

const NO_STORE = { "Cache-Control": "no-store" };

/** The default limit, in bytes. */
export const MAX_JSON_BYTES = 16_384;

export type ReadResult<T> =
  { ok: true; data: T } | { ok: false; response: Response };

function fail(error: string, status: number, extra: object = {}) {
  return {
    ok: false as const,
    response: Response.json({ error, ...extra }, { status, headers: NO_STORE }),
  };
}

/**
 * The body, or null if it is larger than `maxBytes`. A chunked body has no
 * content-length, thus stop at the limit: do not read it all.
 */
async function readBytes(
  request: Request,
  maxBytes: number,
): Promise<Buffer<ArrayBuffer> | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * The same request with its body in memory, or a 413 if the body is larger
 * than `maxBytes`. For a handler that reads the body with no limit.
 */
export async function limitBody(
  request: Request,
  maxBytes: number,
): Promise<ReadResult<Request>> {
  if (!request.body) return { ok: true, data: request };
  const route = new URL(request.url).pathname;
  const length = Number(request.headers.get("content-length") ?? 0);
  let bytes: Buffer<ArrayBuffer> | null;
  try {
    bytes = length > maxBytes ? null : await readBytes(request, maxBytes);
  } catch {
    // The client left before the end of the body (#175).
    log.debug("request", "aborted", { route });
    return fail("aborted", 400);
  }
  if (bytes === null) {
    log.warn("request", "refused", {
      route,
      status: 413,
      reason: "too_large",
    });
    return fail("too_large", 413);
  }
  const { url, method, headers, signal } = request;
  return {
    ok: true,
    data: new Request(url, { method, headers, signal, body: bytes }),
  };
}

export async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
  options: { maxBytes?: number } = {},
): Promise<ReadResult<z.output<S>>> {
  const maxBytes = options.maxBytes ?? MAX_JSON_BYTES;
  // A refused body: a client bug, or an old client. The path has IDs only;
  // never log the body.
  const refuse = (
    reason: string,
    status: number,
    extra?: { issues: unknown[] },
  ) => {
    log.warn("request", "refused", {
      route: new URL(request.url).pathname,
      status,
      reason,
      issues: extra?.issues.length,
    });
    return fail(reason, status, extra);
  };
  const type = request.headers.get("content-type")?.split(";")[0].trim();
  if (type?.toLowerCase() !== "application/json") {
    return refuse("unsupported_media_type", 415);
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) return refuse("too_large", 413);

  let text: string | null;
  try {
    const bytes = await readBytes(request, maxBytes);
    // As request.text(): UTF-8, with no BOM.
    text = bytes && new TextDecoder().decode(bytes);
  } catch {
    // The client left before the end of the body (#175): for example, a
    // page that closes during a push. Nobody gets the response.
    log.debug("request", "aborted", {
      route: new URL(request.url).pathname,
    });
    return fail("aborted", 400);
  }
  if (text === null) return refuse("too_large", 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse("invalid_json", 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return refuse("invalid_request", 400, {
      issues: parsed.error.issues.slice(0, 20).map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }
  return { ok: true, data: parsed.data };
}
