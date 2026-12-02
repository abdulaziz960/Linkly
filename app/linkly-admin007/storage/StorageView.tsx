"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { effectiveCapacityGb, formatBytes, STORAGE_KIND_LABELS, STORAGE_KINDS, storageMeter, totalBytes, type StorageBreakdown, type StorageKind } from "../../../lib/storage";
import { Badge, Button, EmptyState, Section, Segmented, StatCard } from "../ds/primitives";
import { adminRequest } from "../ds/forms";
import { useToast } from "../ds/Toast";
import Icon from "../ds/Icon";

export type StorageRow = { tenantId: string; companyName: string; plan: string; breakdown: StorageBreakdown; extraGb: number; extraMonthly: number };

type Filter = "all" | "files" | "near" | "over";
const PAGE = 20;
const percentOf = (part: number, whole: number) => {
  if (!part || !whole) return "0%";
  const value = (part / whole) * 100;
  return value < 1 ? "أقل من 1%" : `${Math.round(value)}%`;
};

/** One bar split by kind of file; its length is the used share of `scale`. Each kind keeps its colour everywhere on the page. */
function Bar({ breakdown, scale, label }: { breakdown: StorageBreakdown; scale: number; label: string }) {
  const used = totalBytes(breakdown);
  const width = scale > 0 ? Math.min(100, (used / scale) * 100) : 0;
  return (
    <div className="stg-track" role="img" aria-label={label}>
      <div className="stg-fill" style={{ width: `${used > 0 ? Math.max(width, 1.5) : 0}%` }}>
        {STORAGE_KINDS.filter((kind) => breakdown[kind] > 0).map((kind) => (
          <span key={kind} data-kind={kind} style={{ flexGrow: breakdown[kind] }} title={`${STORAGE_KIND_LABELS[kind].ar}: ${formatBytes(breakdown[kind])}`} />
        ))}
      </div>
    </div>
  );
}

export default function StorageView({ rows, plans, capacities, measuredAt, canEdit, gbPrice }: { rows: StorageRow[]; plans: string[]; capacities: Record<string, number>; measuredAt: string; canEdit: boolean; gbPrice: number }) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(plans.map((plan) => [plan, capacities[plan] ? String(capacities[plan]) : ""])));
  const [price, setPrice] = useState(gbPrice ? String(gbPrice) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState(false);

  const clients = rows.map((row) => {
    const used = totalBytes(row.breakdown);
    const capacity = effectiveCapacityGb(capacities[row.plan] ?? 0, row.extraGb);
    return { ...row, used, capacity, meter: storageMeter(used, capacity) };
  }).sort((a, b) => b.used - a.used);
  const kinds = Object.fromEntries(STORAGE_KINDS.map((kind) => [kind, rows.reduce((sum, row) => sum + row.breakdown[kind], 0)])) as StorageBreakdown;
  const total = totalBytes(kinds);
  const withFiles = clients.filter((row) => row.used > 0);
  const largest = withFiles[0];
  const near = clients.filter((row) => row.meter?.level === "near").length;
  const over = clients.filter((row) => row.meter?.level === "over").length;
  const sized = Object.keys(capacities).length;

  const needle = query.trim().toLowerCase();
  const matching = clients.filter((row) =>
    (!needle || row.companyName.toLowerCase().includes(needle))
    && (filter === "all" || (filter === "files" ? row.used > 0 : row.meter?.level === filter)));
  const shown = all ? matching : matching.slice(0, PAGE);

  async function save() {
    setBusy(true);
    setError("");
    const result = await adminRequest("/api/admin/storage", { method: "PUT", body: { capacities: values, gbPrice: price } });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    toast("success", "حُفظت المساحات والسعر");
    router.refresh();
  }

  return (
    <>
      <div className="stg-measured">
        <span>آخر قياس: {new Date(measuredAt).toLocaleString("ar-SA-u-ca-gregory-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" })}</span>
        <a className="ds-btn" data-variant="secondary" href="/linkly-admin007/storage?refresh=1">قياس الآن</a>
      </div>

      <div className="ds-stat-grid">
        <StatCard label="المساحة المستخدمة" value={formatBytes(total)} hint="ملفات كل العملاء" icon="chart" />
        <StatCard label="عملاء لديهم ملفات" value={String(withFiles.length)} hint={`من ${clients.length} عميل`} icon="users" tone="info" />
        <StatCard label="الأكثر استخدامًا" value={largest ? formatBytes(largest.used) : "—"} hint={largest ? largest.companyName : "لا ملفات بعد"} icon="zap" />
        <StatCard label="تجاوزوا مساحة باقتهم" value={sized ? String(over) : "—"} hint={sized ? `و${near} اقتربوا منها (80% فأكثر)` : "لم تحدد مساحة لأي باقة"} icon="alert" tone={over ? "danger" : near ? "warning" : "neutral"} />
      </div>

      <Section id="storage-kinds" title="أين تذهب المساحة">
        <div className="ds-card ds-card-pad stg-kinds">
          {total > 0 ? <Bar breakdown={kinds} scale={total} label="توزيع المساحة حسب نوع الملفات" /> : null}
          <ul className="stg-legend">
            {STORAGE_KINDS.map((kind: StorageKind) => (
              <li key={kind}><i data-kind={kind} /><span>{STORAGE_KIND_LABELS[kind].ar}</span><b>{formatBytes(kinds[kind])}</b><small>{percentOf(kinds[kind], total)}</small></li>
            ))}
          </ul>
        </div>
      </Section>

      <Section id="storage-clients" title="العملاء" description={`${matching.length} من ${clients.length} · من الأكثر استخدامًا`}>
        <div className="ds-toolbar">
          <div className="ds-search">
            <Icon name="search" size={17} />
            <input className="ds-input" type="search" placeholder="ابحث باسم الشركة…" aria-label="بحث في العملاء" value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <Segmented label="التصفية" value={filter} onChange={setFilter} options={[{ value: "all", label: "الكل" }, { value: "files", label: "لديهم ملفات" }, { value: "near", label: `اقتربوا (${near})` }, { value: "over", label: `تجاوزوا (${over})` }]} />
        </div>
        {shown.length ? (
          <div className="ds-card stg-list">
            {shown.map((row) => (
              <div className="stg-row" key={row.tenantId} data-storage-row={row.tenantId}>
                <div className="stg-who">
                  <Link href={`/linkly-admin007/clients/${row.tenantId}`}>{row.companyName}</Link>
                  <small>{row.plan}</small>
                </div>
                <div className="stg-use">
                  <Bar breakdown={row.breakdown} scale={row.capacity ? row.capacity * 1024 ** 3 : largest?.used ?? 0} label={`${row.companyName}: ${formatBytes(row.used)}`} />
                  <small>{STORAGE_KINDS.filter((kind) => row.breakdown[kind] > 0).map((kind) => `${STORAGE_KIND_LABELS[kind].ar} ${formatBytes(row.breakdown[kind])}`).join(" · ") || "لا ملفات"}</small>
                </div>
                <div className="stg-size">
                  <b>{formatBytes(row.used)}</b>
                  <small>{row.capacity ? `من ${row.capacity} جيجا` : "بدون حد"}</small>
                  {row.extraGb ? <small>منها {row.extraGb} إضافية{row.extraMonthly ? ` · ${row.extraMonthly} ر.س شهريًا` : " (ملغاة)"}</small> : null}
                </div>
                <div className="stg-state">
                  {row.meter ? <Badge tone={row.meter.level === "over" ? "danger" : row.meter.level === "near" ? "warning" : "success"}>{row.meter.level === "over" ? "تجاوز" : row.meter.level === "near" ? "اقترب" : "ضمن الحد"} {row.meter.percent}%</Badge> : null}
                </div>
              </div>
            ))}
          </div>
        ) : <EmptyState icon="search" title="لا عملاء بهذا البحث" />}
        {matching.length > PAGE ? <div className="stg-more"><Button onClick={() => setAll(!all)}>{all ? `أول ${PAGE} فقط` : `عرض الكل (${matching.length})`}</Button></div> : null}
        <p className="stg-note">طول الشريط من مساحة الباقة إن حُددت، وإلا فمقارنة بأكثر العملاء استخدامًا.</p>
      </Section>

      {canEdit ? (
        <Section id="storage-plans" title="مساحة كل باقة وسعر الزيادة" description="إذا حددت رقمًا يرى عملاء الباقة استخدامهم من هذا الرقم في صفحة «التخزين» عندهم. اتركها فارغة فيرون المستخدم بدون حد.">
          <div className="ds-card ds-card-pad">
            <div className="stg-plans">
              {plans.map((plan) => (
                <label className="ds-field" key={plan}>{plan}
                  <input className="ds-input" dir="ltr" inputMode="decimal" placeholder="بدون" value={values[plan] ?? ""} onChange={(event) => setValues({ ...values, [plan]: event.target.value })} />
                </label>
              ))}
            </div>
            <div className="stg-price">
              <label className="ds-field">سعر الجيجا الإضافية شهريًا (ر.س قبل الضريبة)
                <input className="ds-input" dir="ltr" inputMode="decimal" placeholder="لا تُباع" value={price} onChange={(event) => setPrice(event.target.value)} />
                <small>يدفع العميل حصة الأيام الباقية الآن، ثم ينضاف على كل تجديد. تغيير السعر لا يغير سعر من اشترى قبله. اتركه فارغًا لإيقاف البيع.</small>
              </label>
            </div>
            {error ? <p role="alert" className="stg-error">{error}</p> : null}
            <Button variant="primary" loading={busy} onClick={() => void save()}>حفظ المساحات والسعر</Button>
          </div>
        </Section>
      ) : null}
    </>
  );
}
