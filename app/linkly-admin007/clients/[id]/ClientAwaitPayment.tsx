"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "../../ds/Dialog";
import { Button } from "../../ds/primitives";
import { adminRequest } from "../../ds/forms";
import { useToast } from "../../ds/Toast";
import { SELLABLE_BILLING_CYCLES, priceForCycle, type BillingCycle } from "../../../../lib/billing-pricing";

/** Ends the free trial now and asks the client to pay first, without deleting anything (PATCH /api/admin/clients/[id]/awaiting-payment). */
export default function ClientAwaitPayment({ tenantId, plan, planMonthlyPrice }: { tenantId: string; plan: string; planMonthlyPrice: number }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [cycle, setCycle] = useState<BillingCycle>("شهري");
  const [price, setPrice] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const total = Number(price) >= 1 ? priceForCycle(Number(price), cycle) : 0;

  function start() {
    setCycle("شهري");
    setPrice(planMonthlyPrice ? String(planMonthlyPrice) : "");
    setError("");
    setOpen(true);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const result = await adminRequest(`/api/admin/clients/${encodeURIComponent(tenantId)}/awaiting-payment`, {
      method: "PATCH",
      body: { billingCycle: cycle, monthlyPrice: Number(price) }
    });
    setSaving(false);
    if (!result.ok) return setError(result.error);
    toast("success", "صار العميل بانتظار الدفع");
    setOpen(false);
    router.refresh();
  }

  return (
    <>
      <Button variant="outline" icon="card" onClick={start}>تحويل إلى بانتظار الدفع</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        beforeClose={() => !saving}
        size="sm"
        title="تحويل إلى بانتظار الدفع"
        description="تنتهي التجربة الآن وتُقفل لوحة العميل حتى يدفع، ثم تُفتح تلقائيًا. لا يُحذف أي شيء من بياناته."
        footer={<><Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>إلغاء</Button><Button variant="primary" type="submit" form="client-await-payment" loading={saving}>تحويل</Button></>}
      >
        <form id="client-await-payment" onSubmit={submit} style={{ display: "grid", gap: 10 }}>
          <label className="ds-field">
            دورة الفوترة
            <select className="ds-select" value={cycle} disabled={saving} onChange={(event) => setCycle(event.target.value as BillingCycle)}>
              {SELLABLE_BILLING_CYCLES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="ds-field">
            السعر الشهري قبل الضريبة (ر.س)
            <input className="ds-input" type="number" min={1} step={1} required value={price} disabled={saving} onChange={(event) => setPrice(event.target.value)} />
          </label>
          {total ? <p className="ds-field-hint" style={{ margin: 0 }}>{plan}: يدفع العميل {total.toLocaleString("en-US")} ر.س {cycle === "سنوي" ? "عن السنة" : "عن الشهر"} قبل الضريبة.</p> : null}
          {error ? <p className="ds-field-error" role="alert">{error}</p> : null}
        </form>
      </Dialog>
    </>
  );
}
