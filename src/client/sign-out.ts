// Sign-out (#103, #181). The server ends the session first. Only then the
// browser deletes the data, the pages, and the push subscription of the
// user. Thus a sign-out that cannot reach the server deletes nothing, and
// the next person on this device gets no data and no pushes of the last
// user.
import { CLEAR_PAGES_MESSAGE } from "@/shared/offline";
import { clearAppBadge } from "./badge";
import type { SubscriptionInfo } from "@/shared/push";
import { getClientDb } from "./db";
import { reportError } from "./report";
import { clearAsked } from "./ask";
import { clearGroupBySection } from "./sections";
import { getSyncEngine, stopSync } from "./sync";
import { clearForSignOut, pendingCount } from "./sync/local";

/** Each step can fail alone: the next steps still run. */
async function step(name: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (error) {
    console.error(`Sign-out step failed: ${name}`, error);
    reportError("sign-out", error);
  }
}

/** The longest wait for each server request of the sign-out. */
const SERVER_TIMEOUT_MS = 10_000;

/** The push subscription of this browser, or null. */
async function pushSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker?.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

/**
 * Delete the device row of this browser on the server. It needs the
 * session, thus it runs before the server sign-out.
 */
async function removePushRow() {
  const subscription = await pushSubscription();
  if (!subscription) return;
  const res = await fetch("/api/push/subscriptions", {
    cache: "no-store",
    signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
  });
  if (!res.ok) return;
  const { subscriptions } = (await res.json()) as {
    subscriptions: SubscriptionInfo[];
  };
  const row = subscriptions.find((s) => s.endpoint === subscription.endpoint);
  if (row) {
    await fetch(`/api/push/subscriptions/${row.id}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
    });
  }
}

/**
 * Remove the push subscription of this browser. It runs after the server
 * sign-out, also when removePushRow() failed (#181): the device must not
 * get the pushes of the last user. The server deletes a row whose
 * subscription is gone at the next push (404 or 410).
 */
async function unsubscribePush() {
  await (await pushSubscription())?.unsubscribe();
}

/**
 * End the session on the server (Better Auth). True if the server
 * answered with success. A session that is already gone is a success too.
 */
async function endSession(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ disableRedirect: true }),
      cache: "no-store",
      signal: AbortSignal.timeout(SERVER_TIMEOUT_MS),
    });
    if (!res.ok) {
      reportError(
        "sign-out",
        Object.assign(new Error(`HTTP ${res.status}`), { status: res.status }),
      );
    }
    return res.ok;
  } catch (error) {
    reportError("sign-out", error);
    return false;
  }
}

/** The time that the sign-out waits for the service worker. */
const WORKER_TIMEOUT_MS = 5000;

/**
 * Tell the service worker to delete its page caches, and wait for its
 * answer. A fetch of the worker that started before (for example the list
 * shell of a CACHE_URLS message) then does not put a page back (#119).
 */
async function clearWorkerCaches() {
  const worker = (await navigator.serviceWorker?.getRegistration())?.active;
  if (!worker) return;
  const channel = new MessageChannel();
  await Promise.race([
    new Promise((resolve) => {
      channel.port1.onmessage = resolve;
      worker.postMessage({ type: CLEAR_PAGES_MESSAGE }, [channel.port2]);
    }),
    new Promise((resolve) => setTimeout(resolve, WORKER_TIMEOUT_MS)),
  ]);
  channel.port1.close();
}

/**
 * Delete the runtime caches of the service worker: the pages of the user.
 * The precache has only the build files and the offline page: it stays.
 * The worker deletes them first. Then this page deletes them too, also if
 * the worker did not answer.
 */
async function clearPageCaches() {
  if (typeof caches === "undefined") return;
  await step("worker caches", clearWorkerCaches);
  for (const name of await caches.keys()) {
    if (!name.includes("precache")) await caches.delete(name);
  }
}

/**
 * Sync the last changes if the browser is online. It gives the number of
 * ops that the server does not have. The sync does not reject on an error,
 * thus count after it (#115). If there are some, ask before sign-out: the
 * sign-out deletes them.
 */
export async function syncBeforeSignOut(): Promise<number> {
  if (navigator.onLine) await step("sync", () => getSyncEngine().sync());
  try {
    return await pendingCount(getClientDb());
  } catch (error) {
    console.error("Sign-out step failed: count", error);
    reportError("sign-out", error);
    return 0;
  }
}

/**
 * Sign out: the server first, then the device. Call syncBeforeSignOut()
 * first. It gives false, and deletes nothing, if the browser is offline or
 * the server did not end the session (#181). Then the user can sign out
 * later, and no change is lost.
 *
 * After the server sign-out: stop sync and wait for its run in flight,
 * then delete the push subscription, the app icon badge (#161), the cached
 * pages, the local data, the "Group by section" setting, and the times of
 * the requests to add items (#224). The device
 * keeps its client ID, its clock, and "Keep screen on".
 */
export async function signOutAndClear(): Promise<boolean> {
  if (navigator.onLine === false) return false;
  await step("push row", removePushRow);
  if (!(await endSession())) return false;
  await step("sync", stopSync);
  await step("push", unsubscribePush);
  await clearAppBadge();
  await step("caches", clearPageCaches);
  await step("data", () => clearForSignOut(getClientDb()));
  clearGroupBySection();
  clearAsked();
  return true;
}
