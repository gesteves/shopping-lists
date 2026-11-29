"use client";

import type { ReactNode } from "react";
import { useMedia } from "@/client/use-media";

/** The `lg` breakpoint of Tailwind. */
export const WIDE = "(min-width: 64rem)";
/** Below the `lg` breakpoint. */
export const NARROW = "not all and (min-width: 64rem)";

/**
 * Mounts `children` only while `query` matches (#183). Thus a hidden list
 * index runs no queries. The server and the hydration render the children
 * for each width, thus the HTML does not change and React finds no
 * mismatch. CSS must hide them where the query does not match: then the
 * unmount after the hydration does not move the page.
 */
export function MediaOnly({
  query,
  children,
}: {
  query: string;
  children: ReactNode;
}) {
  return useMedia(query, true) ? children : null;
}
