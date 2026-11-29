import { requireApiUser } from "@/lib/session";
import { readJson } from "@/server/json";
import { log } from "@/server/log";
import { setDisplayName } from "@/server/profiles";
import { displayNameSchema, type DisplayNameResponse } from "@/shared/profile";

/**
 * Set the display name of the signed-in user (#212). An empty name goes back
 * to the Google name. The reply has the name that the app now shows.
 */
export async function PUT(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readJson(request, displayNameSchema);
  if (!body.ok) return body.response;
  const result = setDisplayName(user.id, body.data.displayName);
  if (!result) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  // No name in the log.
  log.info("auth", "display-name", {
    user: user.id,
    reset: result.reset ? "yes" : "no",
  });
  return Response.json({ name: result.name } satisfies DisplayNameResponse, {
    headers: { "Cache-Control": "no-store" },
  });
}
