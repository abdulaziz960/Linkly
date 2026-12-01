import type { Metadata } from "next";
import { findOpenForm } from "../../../lib/car-order-form";
import { cleanCar } from "../../../lib/car-orders";
import { parsePaymentMethod } from "../../../lib/car-order-types";
import { cleanColor, cleanPrice, cleanTrim } from "../../../lib/car-catalog";
import OrderForm from "./OrderForm";
import s from "./order.module.css";

export const dynamic = "force-dynamic";

// A showroom's own page: reached by its link, never listed by search engines.
export const metadata: Metadata = { title: "طلب شراء", robots: { index: false, follow: false } };

/**
 * `?car=`, `?trim=`, `?color=`, `?price=` and `?payment=` carry what the visitor already picked on the showroom's
 * site, so the form opens with it.
 */
export default async function Page({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await params;
  const query = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const form = await findOpenForm(code);
  return (
    <main className={s.page} dir="rtl" lang="ar">
      <div className={s.card}>
        {form ? (
          <>
            <h1>طلب شراء</h1>
            {form.showroom ? <p className={s.showroom}>{form.showroom}</p> : null}
            <OrderForm code={code} cars={form.cars} showroom={form.showroom} picked={{ car: cleanCar(one(query.car)), trim: cleanTrim(one(query.trim)), color: cleanColor(one(query.color)), price: cleanPrice(one(query.price)), payment: parsePaymentMethod(one(query.payment)) ?? "" }} />
          </>
        ) : (
          <>
            <h1>النموذج غير متاح</h1>
            <p className={s.showroom}>تأكد من الرابط، أو تواصل مع المعرض مباشرة.</p>
          </>
        )}
        <p className={s.powered}>مدعوم من <a href="https://linklysa.io" target="_blank" rel="noopener noreferrer">Linkly</a> · <a href="/privacy" target="_blank">سياسة الخصوصية</a></p>
      </div>
    </main>
  );
}
