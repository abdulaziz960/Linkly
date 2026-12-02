"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CYCLE_MONTHS } from "../../../lib/billing-pricing";
import { daysUntil, MAX_EXTRA_GB, proratedStorageSar } from "../../../lib/storage";
import type { StorageSale } from "../../../lib/storage-addon";
import { VAT_RATE } from "../../../lib/vat";

const SIZES = [5, 10, 20, 50];

/** Adding monthly storage. The prices shown are worked out again by the server when the payment is made. */
export default function BuyStorage({ sale, taxed, lang, urgent }: { sale: StorageSale; taxed: boolean; lang: "ar" | "en"; urgent: boolean }) {
  const t = (ar: string, en: string) => (lang === "en" ? en : ar);
  const router = useRouter();
  const [gb, setGb] = useState("10");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = Number(gb);
  const valid = Number.isInteger(count) && count >= 1 && count <= MAX_EXTRA_GB;
  const withTax = (sar: number) => (Math.round(sar * (taxed ? 1 + VAT_RATE : 1) * 100) / 100).toLocaleString("en-US");
  const monthly = valid ? Math.round(count * sale.gbPrice * 100) / 100 : 0;
  const months = CYCLE_MONTHS[sale.billingCycle];
  const until = sale.renewalAt.slice(0, 10);
  const tax = taxed ? t(" شامل الضريبة", " incl. VAT") : "";

  async function buy() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/billing/storage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gb: count }) });
      const payload = await response.json().catch(() => null) as { data?: { paymentId?: string }; error?: string } | null;
      if (response.ok && payload?.data?.paymentId) { router.push(`/billing/pay/storage/${encodeURIComponent(payload.data.paymentId)}`); return; }
      setError(payload?.error || t("تعذر بدء الدفع، حاولوا مرة أخرى", "Could not start the payment, try again"));
    } catch {
      setError(t("تعذر الاتصال، حاولوا مرة أخرى", "Could not connect, try again"));
    }
    setBusy(false);
  }

  return (
    <section className="storage-card storage-buy" data-urgent={urgent || undefined} aria-labelledby="storage-buy-title">
      <h2 id="storage-buy-title">{t("زيادة المساحة", "Add storage")}</h2>
      <p>{t(`${sale.gbPrice} ر.س لكل جيجا شهريًا${taxed ? " + الضريبة" : ""}، وتلغونها متى شئتم.`, `${sale.gbPrice} SAR per GB a month${taxed ? " + VAT" : ""}. Cancel whenever you like.`)}</p>
      <div className="storage-sizes" role="group" aria-label={t("الحجم", "Size")}>
        {SIZES.map((size) => <button type="button" key={size} aria-pressed={count === size} onClick={() => setGb(String(size))}>{t(`${size} جيجا`, `${size} GB`)}</button>)}
        <label>{t("أو اكتبوا العدد", "Or type a number")}<input dir="ltr" inputMode="numeric" value={gb} onChange={(event) => setGb(event.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
      </div>
      {valid ? (
        <dl className="storage-sum">
          <div><dt>{t(`الآن (عن ${daysUntil(sale.renewalAt)} يومًا حتى ${until})`, `Now (${daysUntil(sale.renewalAt)} days, until ${until})`)}</dt><dd>{withTax(proratedStorageSar(monthly, sale.renewalAt))} {t("ر.س", "SAR")}{tax}</dd></div>
          <div><dt>{months === 1 ? t("ثم مع كل تجديد شهري", "Then with every monthly renewal") : t(`ثم مع كل تجديد (${months} شهرًا)`, `Then with every renewal (${months} months)`)}</dt><dd>+ {withTax(monthly * months)} {t("ر.س", "SAR")}{tax}</dd></div>
        </dl>
      ) : null}
      <p>{t("يشمل التجديد التلقائي إن كان مفعّلًا.", "Included in auto-renewal if it is on.")}</p>
      {error ? <p className="billing-error" role="alert">{error}</p> : null}
      <button type="button" className="storage-pay" disabled={!valid || busy} onClick={() => void buy()}>
        {valid ? t(`ادفعوا ${withTax(proratedStorageSar(monthly, sale.renewalAt))} ر.س الآن`, `Pay ${withTax(proratedStorageSar(monthly, sale.renewalAt))} SAR now`) : t("اختاروا الحجم", "Choose a size")}
      </button>
    </section>
  );
}
