"use client";

import { Switch } from "../ds/primitives";

/** Whether this one quote shows the company's bank details to its client (in the quote, the payment page and the payment email). */
export default function BankVisibility({ checked, onChange, disabled }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  return (
    <div className="quote-bank-toggle">
      <div><b>إظهار البيانات البنكية</b><Switch checked={checked} onChange={onChange} label="إظهار البيانات البنكية" disabled={disabled} /></div>
      <small>{checked ? "تظهر للعميل في العرض وصفحة السداد وإيميل رابط السداد." : "مخفية عن العميل في هذا العرض فقط، وتبقى محفوظة."}</small>
    </div>
  );
}
