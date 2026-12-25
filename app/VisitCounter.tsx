"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { countedPath } from "../lib/visits";

let lastPath = "";

function refused() {
  if (document.cookie.split("; ").includes("linkly_consent=rejected")) return true;
  try { return window.localStorage.getItem("linkly-analytics-consent") === "rejected"; } catch { return false; }
}

/**
 * Tells the server a public page was opened, for the admin panel's analytics page. It stores nothing on the visitor's
 * device, skips anyone who refused analytics, and uses a beacon: the page never waits for it.
 */
export default function VisitCounter() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname || pathname === lastPath) return;
    const first = !lastPath;
    lastPath = pathname;
    if (!countedPath(pathname) || navigator.webdriver || refused()) return;
    // Only the page the visitor landed on can tell where they came from.
    const from = first ? { referrer: document.referrer.slice(0, 1000), utm: new URLSearchParams(window.location.search).get("utm_source")?.slice(0, 40) } : {};
    navigator.sendBeacon?.("/api/visit", JSON.stringify({ path: pathname, ...from }));
  }, [pathname]);
  return null;
}
