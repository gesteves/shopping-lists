"use client";

import { useEffect } from "react";

/**
 * Sets `data-hydrated` on <html> after the first hydration (#176). The e2e
 * tests wait for it before a click: a click before hydration is lost. It is
 * not a theme class: the color scheme never comes from JavaScript.
 */
export function HydrationMarker() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "";
  }, []);
  return null;
}
