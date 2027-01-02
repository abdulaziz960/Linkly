"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { priceForCycle, type BillingCycle } from "../../../../lib/billing-pricing";
import { isExtraPrice, MAX_EXTRA_PRICE_SAR, MAX_EXTRA_USERS } from "../../../../lib/extras-pricing";
import { adminRequest } from "../../ds/forms";
import { Button, Section } from "../../ds/primitives";
import { useToast } from "../../ds/Toast";
import { formatNumber } from "../../utils";

type Info = {
  extraUsers: number;
  planLimit: number;
  usersNow: number;
  unitPrice: number;
  billingCycle: BillingCycle;
  otherCharges: number | null;
  renewalAt: string;
  billedByStore: boolean;
};

/** Adds users beyond the client's plan. They open at once; their price joins the next invoice and every renewal after it. */
export default function ClientExtraUsersPanel({ tenantId }: { tenantId: string }) {
  const toast = useToast();
  const router = useRouter();
  const url = `/api/admin/clients/${encodeURIComponent(tenantId)}/extra-users`;
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  const [extra, setExtra] = useState("0");
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((response) => response.json())
      .then((result: { ok?: boolean; data?: Info }) => {
        if (cancelled) return;
        if (!result.ok || !result.data) return setFailed(true);
        setInfo(result.data);
        setExtra(String(result.data.extraUsers));
        setPrice(String(result.data.unitPrice));
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [url]);

  const count = Number(extra);
  const valid = extra.trim() !== "" && Number.isInteger(count) && count >= 0 && count <= MAX_EXTRA_USERS;

  const priceValue = price.trim() === "" ? Number.NaN : Number(price);

  async function save() {
    if (!valid) return toast("error", "تعذر الحفظ", `اكتب عددًا بين 0 و${MAX_EXTRA_USERS}.`);
    if (!isExtraPrice(priceValue)) return toast("error", "تعذر الحفظ", `اكتب سعرًا بين 0 و${MAX_EXTRA_PRICE_SAR} ريال، بدون كسور.`);
    setSaving(true);
    const result = await adminRequest<Info>(url, { method: "PUT", body: { extraUsers: count, unitPrice: priceValue } });
    setSaving(false);
    if (!result.ok) return toast("error", "تعذر الحفظ", result.error);
    setInfo(result.data);
    toast("success", "تم حفظ المستخدمين الإضافيين", "السعر يدخل في الفاتورة القادمة للعميل.");
    router.refresh();
  }

  if (!info) return <Section title="مستخدمون إضافيون" description={failed ? "تعذر التحميل. حدّث الصفحة." : "جارٍ التحميل…"}><div className="ds-card ds-card-pad" /></Section>;

  const shown = valid ? count : 0;
  const added = priceForCycle(shown * (isExtraPrice(priceValue) ? priceValue : 0), info.billingCycle);
  const period = info.billingCycle === "شهري" ? "شهريًا" : `لكل دورة (${info.billingCycle})`;
  return (
    <Section
      title="مستخدمون إضافيون"
      description="يُفتحون للعميل فورًا، وسعرهم يدخل في فاتورته القادمة وكل تجديد بعدها."
      actions={<Button variant="primary" loading={saving} onClick={() => void save()}>حفظ</Button>}
    >
      <div className="ds-card ds-card-pad" style={{ display: "grid", gap: 16 }}>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="extra-users">
            عدد المستخدمين الإضافيين
            <small>فوق حد الباقة ({formatNumber(info.planLimit)}).</small>
          </label>
          <input id="extra-users" className="ds-input" type="number" min={0} max={MAX_EXTRA_USERS} inputMode="numeric" value={extra} onChange={(event) => setExtra(event.target.value)} />
        </div>
        <div className="ds-num-row">
          <label className="ds-field" htmlFor="extra-users-price">
            سعر المستخدم الواحد شهريًا (ريال)
            <small>قبل الضريبة. لهذا العميل فقط.</small>
          </label>
          <input id="extra-users-price" className="ds-input" type="number" min={0} max={MAX_EXTRA_PRICE_SAR} inputMode="numeric" value={price} onChange={(event) => setPrice(event.target.value)} />
        </div>
        {info.billedByStore ? <p className="ds-fieldset-hint" role="status">فاتورة هذا العميل تصدر من منصة المتجر (سلة أو شوبيفاي)، فلا يمكن إضافة سعر إليها من هنا. اجعل السعر 0 لإضافتهم مجانًا.</p> : null}
        <dl className="ds-fieldset-hint" style={{ display: "grid", gap: 6, margin: 0 }}>
          <div>الحد بعد الإضافة: <b>{formatNumber(info.planLimit + shown)}</b> · المستخدمون الآن: <b>{formatNumber(info.usersNow)}</b></div>
          <div>يُضاف على الاشتراك: <b>{formatNumber(added)} ريال</b> {period}</div>
          {info.otherCharges !== null ? <div>الفاتورة القادمة{info.renewalAt ? ` (${info.renewalAt})` : ""}: <b>{formatNumber(info.otherCharges + added)} ريال</b> قبل الضريبة</div> : null}
        </dl>
      </div>
    </Section>
  );
}
