"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { formatBytes, STORAGE_KIND_LABELS, STORAGE_KINDS, storageMeter, totalBytes, type StorageBreakdown } from "../../../lib/storage";
import { Badge, Button } from "../ds/primitives";
import { adminRequest } from "../ds/forms";
import { useToast } from "../ds/Toast";

export type StorageRow = { tenantId: string; companyName: string; plan: string; breakdown: StorageBreakdown };

const LEVEL_TONE = { ok: "success", near: "warning", over: "danger" } as const;

/** What each client's files take up, and the size set for each package. Showing only: no client is stopped. */
export default function StorageSection({ rows, plans, capacities, measuredAt, canEdit }: { rows: StorageRow[]; plans: string[]; capacities: Record<string, number>; measuredAt: string; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(plans.map((plan) => [plan, capacities[plan] ? String(capacities[plan]) : ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const sorted = [...rows].sort((a, b) => totalBytes(b.breakdown) - totalBytes(a.breakdown));
  const shown = all ? sorted : sorted.slice(0, 15);

  async function save() {
    setBusy(true);
    setError("");
    const result = await adminRequest("/api/admin/storage", { method: "PUT", body: { capacities: values } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    toast("success", "حُفظت مساحات الباقات");
    router.refresh();
  }

  return (
    <section className="ds-section" aria-labelledby="storage-heading">
      <header className="ds-section-head">
        <div>
          <h2 id="storage-heading">مساحة التخزين لكل عميل</h2>
          <p>الإجمالي {formatBytes(rows.reduce((sum, row) => sum + totalBytes(row.breakdown), 0))} · آخر قياس {new Date(measuredAt).toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })} · <Link href="/linkly-admin007/usage?refresh=1" prefetch={false}>قياس الآن</Link></p>
        </div>
      </header>

      {canEdit ? (
        <details className="ds-card ds-card-pad" style={{ marginBottom: 12 }}>
          <summary style={{ cursor: "pointer", fontWeight: 800 }}>مساحة كل باقة (جيجا)</summary>
          <p style={{ margin: "8px 0 12px" }}>إذا حددت رقمًا، يظهر لعملاء الباقة شريط استخدامهم في صفحة «الباقات والاشتراك». اتركها فارغة فلا يظهر لهم شيء. لا يُمنع أي عميل من الرفع.</p>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", alignItems: "end" }}>
            {plans.map((plan) => (
              <label className="ds-field" key={plan}>{plan}
                <input className="ds-input" dir="ltr" inputMode="decimal" placeholder="بدون" value={values[plan] ?? ""} onChange={(event) => setValues({ ...values, [plan]: event.target.value })} />
              </label>
            ))}
          </div>
          {error ? <p role="alert" style={{ color: "#b42318", fontWeight: 700 }}>{error}</p> : null}
          <div style={{ marginTop: 12 }}><Button variant="primary" loading={busy} onClick={() => void save()}>حفظ المساحات</Button></div>
        </details>
      ) : null}

      <div className="ds-card ds-card-pad" style={{ display: "grid", gap: 14 }}>
        {shown.map((row) => {
          const used = totalBytes(row.breakdown);
          const capacity = capacities[row.plan] ?? 0;
          const meter = storageMeter(used, capacity);
          return (
            <div key={row.tenantId} data-storage-row={row.tenantId} style={{ display: "grid", gap: 5 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span><Link href={`/linkly-admin007/clients/${row.tenantId}`}><b>{row.companyName}</b></Link> <small>{row.plan}</small></span>
                <span><b>{formatBytes(used)}</b>{meter ? <> من {capacity} جيجا <Badge tone={LEVEL_TONE[meter.level]} dot={false}>{meter.percent}%</Badge></> : null}</span>
              </div>
              {meter ? <div role="progressbar" aria-label={`استخدام ${row.companyName}`} aria-valuenow={Math.min(meter.percent, 100)} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, borderRadius: 99, background: "#e6eceb", overflow: "hidden" }}><div style={{ width: `${Math.min(meter.percent, 100)}%`, height: "100%", background: meter.level === "over" ? "#b42318" : meter.level === "near" ? "#d98c00" : "#157347" }} /></div> : null}
              <small>{STORAGE_KINDS.filter((kind) => row.breakdown[kind] > 0).map((kind) => `${STORAGE_KIND_LABELS[kind].ar} ${formatBytes(row.breakdown[kind])}`).join(" · ") || "لا ملفات"}</small>
            </div>
          );
        })}
        {sorted.length > 15 ? <Button onClick={() => setAll(!all)}>{all ? "أكبر 15 فقط" : `كل العملاء (${sorted.length})`}</Button> : null}
      </div>
    </section>
  );
}
