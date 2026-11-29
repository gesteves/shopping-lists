// The display name (#212). Settings and the server use it.
import { z } from "zod";
import { isBlankName } from "./names";

/** The most characters of a display name. */
export const DISPLAY_NAME_MAX = 40;

/** Control characters: a name must have none. */
const CONTROL = /\p{Cc}/u;

/**
 * A display name as the app keeps it: Unicode NFC, trimmed, and each run of
 * white space changed to one space. A name with no visible character gives
 * "": the app then shows the Google name.
 */
export function cleanDisplayName(value: string): string {
  const clean = value.normalize("NFC").trim().replace(/\s+/g, " ");
  return isBlankName(clean) ? "" : clean;
}

/** PUT /api/profile. An empty name goes back to the Google name. */
export const displayNameSchema = z.strictObject({
  displayName: z
    .string()
    .max(DISPLAY_NAME_MAX)
    .refine((value) => !CONTROL.test(value)),
});

/** The reply of PUT /api/profile: the name that the app now shows. */
export interface DisplayNameResponse {
  name: string;
}
