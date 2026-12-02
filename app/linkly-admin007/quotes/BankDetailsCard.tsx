"use client";

import { useState } from "react";
import type { BankDetails } from "../../../lib/quotes/bank";
import { Button } from "../ds/primitives";
import { adminRequest } from "../ds/forms";
import { useToast } from "../ds/Toast";

const FIELDS: Array<{ key: keyof BankDetails; label: string; ltr?: boolean }> = [
  { key: "bankName", label: "اسم البنك" },
  { key: "accountName", label: "اسم صاحب الحساب" },
  { key: "iban", label: "رقم الآيبان", ltr: true },
  { key: "accountNumber", label: "رقم الحساب (اختياري)", ltr: true }
];

/** Where a client who pays a quotation by transfer sends the money. */
export default function BankDetailsCard({ bank }: { bank: BankDetails }) {
  const toast = useToast();
  const [value, setValue] = useState(bank);
  const [saved, setSaved] = useState(bank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    const result = await adminRequest<{ bank: BankDetails }>("/api/admin/quotes/bank", { method: "PUT", body: value });
    setBusy(false);
    if (!result.ok) { setError(result.error); return; }
    setValue(result.data.bank);
    setSaved(result.data.bank);
    toast("success", "حُفظت بيانات الحساب البنكي");
  }

  return (
    <details className="ds-card ds-card-pad" open={!saved.iban}>
      <summary style={{ cursor: "pointer", fontWeight: 800 }}>الحساب البنكي للتحويل {saved.iban ? <small dir="ltr">••••{saved.iban.slice(-4)}</small> : <small>— لم يُضف بعد، ولا يظهر للعميل</small>}</summary>
      <p style={{ margin: "8px 0 12px" }}>يظهر للعميل في عرض السعر وصفحة السداد ورسالة رابط السداد.</p>
      <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", alignItems: "start" }}>
        {FIELDS.map((field) => (
          <label className="ds-field" key={field.key}>{field.label}
            <input className="ds-input" dir={field.ltr ? "ltr" : undefined} value={value[field.key]} onChange={(event) => setValue({ ...value, [field.key]: event.target.value })} />
          </label>
        ))}
      </div>
      {error ? <div className="quote-note quote-note-bad" role="alert" style={{ marginTop: 10 }}>{error}</div> : null}
      <div style={{ marginTop: 12 }}><Button variant="primary" loading={busy} onClick={() => void save()}>حفظ الحساب</Button></div>
    </details>
  );
}
