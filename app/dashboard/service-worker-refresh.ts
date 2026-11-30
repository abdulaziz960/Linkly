/**
 * An installed app that is resumed from the background does not look for a new service worker by itself (iOS in particular), so a
 * device can keep showing notifications the old way long after a deploy. This asks for the new file when the dashboard opens and every
 * time it comes back to the front, at most once a minute. The worker takes over as soon as it is installed (skipWaiting + claim).
 */
export const UPDATE_EVERY_MS = 60_000;

type Page = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
type Workers = { getRegistration: () => Promise<{ update: () => Promise<unknown> } | undefined> };

export function keepServiceWorkerFresh(page: Page, workers: Workers, now: () => number = Date.now) {
  let last: number | null = null;
  const check = () => {
    if (page.visibilityState !== "visible" || (last !== null && now() - last < UPDATE_EVERY_MS)) return;
    last = now();
    // Offline or a failed fetch: the next return to the app tries again.
    workers.getRegistration().then((registration) => registration?.update()).catch(() => { last = null; });
  };
  check();
  page.addEventListener("visibilitychange", check);
  return () => page.removeEventListener("visibilitychange", check);
}
