import { requireApiUser } from "@/lib/session";
import { INBOX_LIMIT, INBOX_MAX_LIMIT, readInbox } from "@/server/inbox";

/** A whole number in the query, or the default. A bad value is null. */
function intParam(value: string | null, fallback?: number) {
  if (value === null) return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * The inbox entries of the signed-in user (#214), the newest first:
 * `?before=<id>&limit=<n>`.
 */
export async function GET(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const params = new URL(request.url).searchParams;
  const before = intParam(params.get("before"));
  const limit = intParam(params.get("limit"), INBOX_LIMIT);
  if (before === null || limit === null) {
    return Response.json({ error: "invalid" }, { status: 400 });
  }
  return Response.json(
    readInbox(user.id, { before, limit: Math.min(limit!, INBOX_MAX_LIMIT) }),
    { headers: { "Cache-Control": "no-store" } },
  );
}
