import { useCallback, useSyncExternalStore } from "react";

/**
 * True while the media query matches. `serverValue` on the server and
 * during hydration (default false).
 */
export function useMedia(query: string, serverValue = false): boolean {
  // A stable function for each query (#183): a new subscribe function at
  // each render makes React subscribe again.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(query).matches,
    () => serverValue,
  );
}
