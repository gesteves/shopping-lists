// The pages that open offline (#103, #182). This file imports nothing.

/**
 * The app caches this page when it is online. The service worker gives it
 * for a list page that is not in the cache. The list page reads the list ID
 * from the URL, thus the shell shows each list.
 */
export const LIST_SHELL_PATH = "/lists/shell";

/** The page that edits the store sections. */
export const SECTIONS_PATH = "/settings/sections";

/**
 * The pages that the app caches with each page that it shows. Thus they
 * open offline also if this device did not open them online. The section
 * editor opens from the add bar of each list (#182).
 */
export const OFFLINE_PAGES = [LIST_SHELL_PATH, SECTIONS_PATH];

/**
 * The message that the sign-out sends to the service worker: delete the
 * cached pages, and do not cache a fetch that started before it (#119).
 */
export const CLEAR_PAGES_MESSAGE = "CLEAR_PAGES";
