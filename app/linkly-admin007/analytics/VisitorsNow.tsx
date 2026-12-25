"use client";

import { useEffect, useState } from "react";
import type { VisitorsNow as Now } from "../../../lib/visit-store";
import { NOW_MINUTES, pageName } from "../../../lib/visits";

const REFRESH_MS = 15_000;

/** The live count. It refreshes itself while the page is on screen, and does not follow the chosen dates. */
export default function VisitorsNow({ initial }: { initial: Now }) {
  const [now, setNow] = useState(initial);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let closed = false;
    async function refresh() {
      if (document.visibilityState === "hidden") return;
      const response = await fetch("/api/admin/visits/now", { cache: "no-store" }).catch(() => null);
      const body = (response?.ok ? await response.json().catch(() => null) : null) as { data?: Now } | null;
      if (closed) return;
      setStale(!body?.data);
      if (body?.data) setNow(body.data);
    }
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { closed = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, []);

  return (
    <section className="va-live" data-live={(now.visitors > 0 && !stale) || undefined} aria-label="الموجودون في الموقع الآن">
      <div className="va-live-count">
        <strong>{now.visitors.toLocaleString("en-US")}</strong>
        <div>
          <h2><i aria-hidden="true" />في الموقع الآن</h2>
          <p>{stale ? "تعذر التحديث، هذا آخر رقم وصلنا. نحاول مرة ثانية." : `من فتح صفحة خلال آخر ${NOW_MINUTES} دقائق. يتحدث تلقائيًا.`}</p>
        </div>
      </div>
      {now.pages.length ? (
        <ul>{now.pages.map((page) => <li key={page.name}><span>{pageName(page.name)}</span><b>{page.count.toLocaleString("en-US")}</b></li>)}</ul>
      ) : null}
    </section>
  );
}
