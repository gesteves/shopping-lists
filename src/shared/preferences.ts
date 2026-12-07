// The preferences of a user, for all their devices (#241). Settings, the
// server, and the sync use it.
import { z } from "zod";

export interface Preferences {
  /** The emoji shower when a list is all checked off. */
  emojiShower: boolean;
}

/** The preferences of a user with no saved row. */
export const DEFAULT_PREFERENCES: Preferences = { emojiShower: true };

/** PUT /api/preferences: the preferences to change. */
export const preferencesSchema = z.strictObject({
  emojiShower: z.boolean().optional(),
});

/** The reply of PUT /api/preferences is all the preferences of the user. */
export type PreferencesResponse = Preferences;
