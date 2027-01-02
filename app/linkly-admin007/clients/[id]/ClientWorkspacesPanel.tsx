"use client";

import { useEffect, useState } from "react";
import { isExtraPrice, MAX_EXTRA_PRICE_SAR } from "../../../../lib/extras-pricing";
import { Button, Section } from "../../ds/primitives";
import { useToast } from "../../ds/Toast";

type Info = {
  plan: string;
  enabled: boolean;
  extraProjects: number;
  includedByPlan: number;
  maxProjects: number;
  projectsUsed: number;
  unitPrice: number;
  monthlyAddition: number;
};

/** Switches projects (workspaces) on for one client and sets how many extra projects they bought; each one adds to their subscription. */
export default function ClientWorkspacesPanel({ tenantId }: { tenantId: string }) {
  const toast = useToast();
  const [info, setInfo] = useState<Info | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [extra, setExtra] = useState("0");
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/clients/${encodeURIComponent(tenantId)}/workspaces`)
      .then((response) => response.json())
      .then((result: { ok?: boolean; data?: Info }) => {
        if (cancelled || !result.ok || !result.data) return;
        setInfo(result.data);
        setEnabled(result.data.enabled);
        setExtra(String(result.data.extraProjects));
        setPrice(String(result.data.unitPrice));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [tenantId]);

  const priceValue = price.trim() === "" ? Number.NaN : Number(price);

  async function save() {
    if (!isExtraPrice(priceValue)) return toast("error", "تعذر الحفظ", `اكتب سعرًا بين 0 و${MAX_EXTRA_PRICE_SAR} ريال، بدون كسور.`);
    setSaving(true);
    try {
      const response = await fetch(`/api/admin/clients/${encodeURIComponent(tenantId)}/workspaces`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled, extraProjects: Number(extra), unitPrice: priceValue })
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; data?: Info } | null;
      if (!response.ok || !result?.ok || !result.data) {
        toast("error", "تعذر الحفظ", result?.error);
        return;
      }
      setInfo(result.data);
      toast("success", "تم حفظ إعدادات مساحات العمل", "المبلغ الإضافي يدخل في أول فاتورة أو تجديد قادم للعميل.");
    } catch {
      toast("error", "تعذر الحفظ", "تحقق من الاتصال وحاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  if (!info) return <Section title="مساحات العمل" description="جارٍ التحميل…"><div className="ds-card ds-card-pad" /></Section>;

  const extraNumber = Number.isInteger(Number(extra)) && Number(extra) >= 0 ? Number(extra) : 0;
  return (
    <Section
      title="مساحات العمل"
      description={`باقة العميل: ${info.plan}. تقدر تفعّلها لأي باقة. سعر المساحات الإضافية يدخل في فاتورته القادمة وكل تجديد بعدها.`}
      actions={<Button variant="primary" loading={saving} onClick={() => void save()}>حفظ</Button>}
    >
      <div className="ds-card ds-card-pad" style={{ display: "grid", gap: 16 }}>
        <label className="ds-check" data-on={enabled || undefined}>
          <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          <span>تفعيل مساحات العمل لهذا الحساب</span>
        </label>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="ws-extra">
            مساحات عمل إضافية مشتراة
            <small>{info.includedByPlan ? `الباقة تشمل ${info.includedByPlan} مساحة عمل إضافية مجانًا، وهذا العدد فوقها.` : "كل مساحة عمل إضافية تُحتسب على اشتراك العميل."}</small>
          </label>
          <input id="ws-extra" className="ds-input" type="number" min={0} max={50} inputMode="numeric" value={extra} onChange={(event) => setExtra(event.target.value)} />
        </div>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="ws-price">
            سعر المساحة الواحدة شهريًا (ريال)
            <small>قبل الضريبة. لهذا العميل فقط.</small>
          </label>
          <input id="ws-price" className="ds-input" type="number" min={0} max={MAX_EXTRA_PRICE_SAR} inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} />
        </div>
        {enabled && info.includedByPlan + extraNumber === 0 ? <p className="ds-fieldset-hint" role="status">اكتب عدد المساحات الإضافية، لأن باقة العميل لا تشمل أي مساحة إضافية.</p> : null}
        <dl className="ds-fieldset-hint" style={{ display: "grid", gap: 6, margin: 0 }}>
          <div>الحد الأعلى لمساحات العمل (مع مساحة العمل الأساسية): <b>{info.includedByPlan + extraNumber + 1}</b></div>
          <div>المستخدم الآن: <b>{info.projectsUsed}</b></div>
          <div>يُضاف على الاشتراك: <b>{extraNumber * (isExtraPrice(priceValue) ? priceValue : 0)} ريال</b> شهريًا (قبل الضريبة)، بنفس خصم الدورة السنوية.</div>
        </dl>
      </div>
    </Section>
  );
}
