"use client";

import { useEffect } from "react";
import { keepServiceWorkerFresh } from "../service-worker-refresh";

export default function ServiceWorkerRefresh() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    return keepServiceWorkerFresh(document, navigator.serviceWorker);
  }, []);
  return null;
}
