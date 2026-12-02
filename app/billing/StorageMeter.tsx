import { formatBytes, STORAGE_KIND_LABELS, STORAGE_KINDS, storageMeter, totalBytes, type StorageBreakdown } from "../../lib/storage";

export type StorageInfo = { breakdown: StorageBreakdown; capacityGb: number };

/** The account's files against the size set for its package. It informs: nothing is stopped. */
export default function StorageMeter({ storage, lang }: { storage: StorageInfo; lang: "ar" | "en" }) {
  const used = totalBytes(storage.breakdown);
  const meter = storageMeter(used, storage.capacityGb);
  if (!meter) return null;
  const capacity = lang === "ar" ? `${storage.capacityGb} جيجا` : `${storage.capacityGb} GB`;
  const color = meter.level === "over" ? "#b42318" : meter.level === "near" ? "#d98c00" : "#157347";
  return (
    <section className="storage-card" aria-labelledby="storage-title">
      <div className="storage-head">
        <h2 id="storage-title">{lang === "ar" ? "مساحة التخزين" : "Storage"}</h2>
        <b>{lang === "ar" ? `${formatBytes(used, lang)} من ${capacity}` : `${formatBytes(used, lang)} of ${capacity}`}</b>
      </div>
      <div className="storage-bar" role="progressbar" aria-label={lang === "ar" ? "المساحة المستخدمة" : "Storage used"} aria-valuenow={Math.min(meter.percent, 100)} aria-valuemin={0} aria-valuemax={100}><div style={{ width: `${Math.min(meter.percent, 100)}%`, background: color }} /></div>
      <p>
        <strong style={{ color }}>{meter.percent}%</strong>
        {STORAGE_KINDS.filter((kind) => storage.breakdown[kind] > 0).map((kind) => ` · ${STORAGE_KIND_LABELS[kind][lang]} ${formatBytes(storage.breakdown[kind], lang)}`).join("")}
      </p>
      {meter.level !== "ok" ? <p role="status">{lang === "ar" ? (meter.level === "over" ? "تجاوزتم المساحة المحددة لباقتكم. تواصلوا معنا أو اختاروا باقة أكبر." : "اقتربتم من المساحة المحددة لباقتكم.") : (meter.level === "over" ? "You are over your package's storage. Contact us or choose a larger package." : "You are close to your package's storage.")}</p> : null}
    </section>
  );
}
