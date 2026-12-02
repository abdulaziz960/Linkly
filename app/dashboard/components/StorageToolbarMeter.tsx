"use client";

import { useEffect, useState } from "react";
import { formatBytes, GB, storageMeter } from "../../../lib/storage";

/** Beside the Storage icon: how much is used and, when the account has a size, a small bar with the percentage. */
export default function StorageToolbarMeter({ lang, fallback }: { lang: "ar" | "en"; fallback: string }) {
  const [data, setData] = useState<{ used: number; capacityGb: number } | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/billing/storage").then((response) => (response.ok ? response.json() : null)).then((body: { data?: { used: number; capacityGb: number } } | null) => { if (live && body?.data) setData(body.data); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const meter = data ? storageMeter(data.used, data.capacityGb) : null;
  if (!data || !meter) return <span className="top-action-label">{fallback}</span>;
  const used = data.used >= GB / 10 ? String(Math.round((data.used / GB) * 10) / 10) : data.used ? formatBytes(data.used, lang) : "0";
  const of = lang === "en" ? `${used} of ${data.capacityGb} GB` : `${used} من ${data.capacityGb} جيجا`;
  return (
    <span className="top-action-label storage-mini" dir={lang === "en" ? "ltr" : "rtl"} data-level={meter.level}>
      <span>{of}</span>
      <span className="storage-mini-line"><i><b style={{ width: `${Math.min(Math.max(meter.percent, 3), 100)}%` }} /></i><em>{meter.percent}%</em></span>
    </span>
  );
}
