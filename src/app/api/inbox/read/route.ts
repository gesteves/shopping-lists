import { requireApiUser } from "@/lib/session";
import { markInboxRead } from "@/server/inbox";
import { readJson } from "@/server/json";
import { inboxReadSchema } from "@/shared/inbox";

/** Mark the entries up to `lastId` as read, on all devices (#214). */
export async function POST(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readJson(request, inboxReadSchema);
  if (!body.ok) return body.response;
  markInboxRead(user.id, body.data.lastId);
  return new Response(null, { status: 204 });
}
