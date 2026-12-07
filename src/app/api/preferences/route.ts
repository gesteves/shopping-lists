import { requireApiUser } from "@/lib/session";
import { readJson } from "@/server/json";
import { log } from "@/server/log";
import { setPreferences } from "@/server/preferences";
import {
  preferencesSchema,
  type PreferencesResponse,
} from "@/shared/preferences";

/**
 * Change the preferences of the signed-in user (#241), for all their
 * devices. The reply has all the preferences.
 */
export async function PUT(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readJson(request, preferencesSchema);
  if (!body.ok) return body.response;
  const result = setPreferences(user.id, body.data);
  if (!result) {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  log.info("auth", "preferences", { user: user.id });
  return Response.json(result satisfies PreferencesResponse, {
    headers: { "Cache-Control": "no-store" },
  });
}
