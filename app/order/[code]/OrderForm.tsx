"use client";

import { useState } from "react";
import { PAYMENT_LABELS, PAYMENT_METHODS } from "../../../lib/car-order-types";
import { carNames, findCarItem, formatPrice, type CarItem } from "../../../lib/car-catalog";
import s from "./order.module.css";

const EMPTY = { customerName: "", customerPhone: "", car: "", trim: "", color: "", price: "", paymentMethod: "", email: "", city: "", notes: "", website: "" };

type Picked = { car: string; trim: string; color: string; price: string; payment: string };

export default function OrderForm({ code, cars, showroom, picked }: { code: string; cars: CarItem[]; showroom: string; picked: Picked }) {
  const start = { ...EMPTY, car: picked.car, trim: picked.trim, color: picked.color, price: picked.price, paymentMethod: picked.payment };
  const [form, setForm] = useState(start);
  const names = carNames(cars);
  // The car the visitor came with is offered even when the showroom's list names it differently or not at all.
  const options = names.length && picked.car && !names.includes(picked.car) ? [picked.car, ...names] : names;
  const rows = cars.filter((item) => item.name === form.car);
  const trims = rows.map((item) => item.trim).filter(Boolean);
  const item = findCarItem(cars, form.car, form.trim);
  const colors = item?.colors ?? [];
  // The showroom's own price wins; a car that came with the link shows the price it came with.
  const price = rows.length ? item?.price ?? "" : form.price;
  const chooseCar = (event: React.ChangeEvent<HTMLSelectElement>) => setForm((current) => ({ ...current, car: event.target.value, trim: "", color: "", price: "" }));
  const chooseTrim = (event: React.ChangeEvent<HTMLSelectElement>) => setForm((current) => ({ ...current, trim: event.target.value, color: "" }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const set = (key: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.paymentMethod) return setError("اختر طريقة الدفع");
    setBusy(true);
    setError("");
    const response = await fetch(`/api/order-form/${encodeURIComponent(code)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { ok?: boolean; error?: string } | null;
    if (response?.ok && payload?.ok) setSent(true);
    else setError(payload?.error || "تعذر إرسال الطلب، تأكد من الاتصال وحاول مرة أخرى.");
    setBusy(false);
  }

  if (sent) {
    return (
      <div className={s.done} role="status">
        <strong>تم استلام طلبك</strong>
        <p>سيتواصل معك {showroom || "المعرض"} قريبًا.</p>
        <button type="button" className={s.secondary} onClick={() => { setForm(start); setSent(false); }}>إرسال طلب آخر</button>
      </div>
    );
  }

  return (
    <form className={s.form} onSubmit={submit}>
      <label className={s.wide}>الاسم الكامل
        <input value={form.customerName} onChange={set("customerName")} required autoComplete="name" placeholder="اكتب الاسم الكامل" maxLength={100} />
      </label>
      <label>رقم الجوال
        <input value={form.customerPhone} onChange={set("customerPhone")} required type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="05XXXXXXXX" maxLength={20} />
      </label>
      <label>البريد الإلكتروني (اختياري)
        <input value={form.email} onChange={set("email")} type="email" autoComplete="email" dir="ltr" placeholder="example@email.com" maxLength={120} />
      </label>
      <label>السيارة المطلوبة
        {options.length ? (
          <select value={form.car} onChange={chooseCar} required>
            <option value="">اختر السيارة</option>
            {options.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        ) : <input value={form.car} onChange={set("car")} required placeholder="مثال: تويوتا كامري 2026" maxLength={120} />}
      </label>
      {trims.length ? (
        <label>الفئة
          <select value={item?.trim ?? form.trim} onChange={chooseTrim} required>
            <option value="">اختر الفئة</option>
            {rows.map((row) => <option key={row.trim} value={row.trim}>{row.trim || "بدون فئة"}</option>)}
          </select>
        </label>
      ) : rows.length ? null : (
        <label>الفئة (اختياري)
          <input value={form.trim} onChange={set("trim")} maxLength={60} placeholder="مثال: GLE" />
        </label>
      )}
      {colors.length ? (
        <label>اللون
          <select value={form.color} onChange={set("color")} required>
            <option value="">اختر اللون</option>
            {(form.color && !colors.includes(form.color) ? [form.color, ...colors] : colors).map((color) => <option key={color} value={color}>{color}</option>)}
          </select>
        </label>
      ) : rows.length > 1 && !item ? null : (
        <label>اللون (اختياري)
          <input value={form.color} onChange={set("color")} maxLength={40} placeholder="مثال: أبيض" />
        </label>
      )}
      {price ? <p className={`${s.price} ${s.wide}`} role="status">السعر: <strong>{formatPrice(price)}</strong></p> : null}
      <label>المنطقة / المدينة (اختياري)
        <input value={form.city} onChange={set("city")} autoComplete="address-level2" placeholder="مثال: الرياض" maxLength={60} />
      </label>
      <fieldset className={s.wide}>
        <legend>طريقة الدفع</legend>
        <div className={s.methods}>
          {PAYMENT_METHODS.map((method) => (
            <label key={method} data-checked={form.paymentMethod === method || undefined}>
              <input type="radio" name="paymentMethod" value={method} checked={form.paymentMethod === method} onChange={set("paymentMethod")} />
              {PAYMENT_LABELS[method].ar}
            </label>
          ))}
        </div>
      </fieldset>
      <label className={s.wide}>ملاحظات (اختياري)
        <textarea value={form.notes} onChange={set("notes")} placeholder="أي ملاحظات إضافية" maxLength={500} />
      </label>
      {/* Left empty by people; bots fill it. */}
      <input className={s.trap} tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={form.website} onChange={set("website")} />
      {error ? <p className={`${s.error} ${s.wide}`} role="alert">{error}</p> : null}
      <button type="submit" className={`${s.primary} ${s.wide}`} disabled={busy}>{busy ? "جارٍ الإرسال..." : "إرسال طلب الشراء"}</button>
    </form>
  );
}
