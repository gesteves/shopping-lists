"use client";

import { Serwist } from "@serwist/window";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { showToast } from "@/client/toasts";
import { copy } from "@/copy";
import { OFFLINE_PAGES } from "@/shared/offline";

let serwist: Serwist | undefined;
/** The worker that got the offline pages from this page (#183). */
let offlinePagesWorker: ServiceWorker | null = null;

/**
 * Save the current page in the service worker cache, for offline use. Also
 * the list shell (#103): the worker gives it for a list that this device did
 * not open online. And the section editor (#182): "Edit sections…" in the
 * add bar opens it. These go one time for each worker (#183): a new
 * version gets them again.
 */
function cacheCurrentPage() {
  if (!navigator.onLine || !serwist) return;
  const worker = navigator.serviceWorker?.controller ?? null;
  const offline = worker !== null && worker !== offlinePagesWorker;
  if (offline) offlinePagesWorker = worker;
  void serwist.messageSW({
    type: "CACHE_URLS",
    payload: {
      urlsToCache: [location.href, ...(offline ? OFFLINE_PAGES : [])],
    },
  });
}

/**
 * Resolve when the worker is activated. A new worker takes control during
 * its activate step (`clientsClaim`), and that step fetches each cached page
 * again (src/sw/sw.ts). Until the step ends, the browser holds each fetch of
 * the page, also the SVG of a toast icon.
 */
function whenActivated(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    if (worker.state === "activated") return resolve();
    const onChange = () => {
      if (worker.state !== "activated") return;
      worker.removeEventListener("statechange", onChange);
      resolve();
    };
    worker.addEventListener("statechange", onChange);
  });
}

function showNewVersionToast() {
  showToast({
    message: copy.newVersion.message,
    icon: "arrow-rotate-right",
    variant: "brand",
    duration: 0,
    action: { label: copy.common.reload, run: () => location.reload() },
  });
}

/**
 * Registers the service worker (production only) and saves each page that
 * the app shows. Shows a toast with Reload when a new version is activated.
 * It stays until the user closes it. Before activation, the icon of the
 * toast came about one second after the toast.
 */
export function ServiceWorker() {
  const pathname = usePathname();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator) || serwist) return;
    serwist = new Serwist("/sw.js", { scope: "/" });
    serwist.addEventListener("controlling", (event) => {
      const worker = navigator.serviceWorker.controller;
      if (event.isUpdate && worker) {
        void whenActivated(worker).then(showNewVersionToast);
      }
      // The first page load came before the worker: save it now.
      cacheCurrentPage();
    });
    void serwist.register();
  }, []);

  // A client-side navigation loads no HTML. Save the HTML of the new page.
  useEffect(() => {
    if (navigator.serviceWorker?.controller) cacheCurrentPage();
  }, [pathname]);

  return null;
}
