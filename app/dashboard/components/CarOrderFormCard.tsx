"use client";

import { useEffect, useState } from "react";
import { type CarItem } from "../../../lib/car-catalog";
import { useLanguage } from "../i18n";

type Payload = { ok?: boolean; error?: string; data?: { form: { code: string; enabled: boolean; cars: CarItem[] } | null; origin: string; carLimit: number | null } };
type Row = { name: string; trim: string; price: string; colors: string };

const EMPTY_ROW: Row = { name: "", trim: "", price: "", colors: "" };
const toRows = (cars: CarItem[]): Row[] => cars.map((car) => ({ name: car.name, trim: car.trim, price: car.price, colors: car.colors.join("، ") }));

/** The showroom's own order form: switch it on, copy its link, and list the cars a customer picks from. */
export default function CarOrderFormCard() {
  const { t } = useLanguage();
  const [loaded, setLoaded] = useState(false);
  const [code, setCode] = useState("");
  const [origin, setOrigin] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  // The rows as saved: only these have a link that opens the form on them.
  const [saved, setSaved] = useState<CarItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState<number | null>(null);

  function apply(data: NonNullable<Payload["data"]>) {
    setOrigin(data.origin);
    setLimit(data.carLimit);
    setCode(data.form?.code ?? "");
    setEnabled(Boolean(data.form?.enabled));
    setSaved(data.form?.cars ?? []);
    setRows(toRows(data.form?.cars ?? []));
  }

  useEffect(() => {
    void (async () => {
      const response = await fetch("/api/car-orders/form", { cache: "no-store" }).catch(() => null);
      const payload = await response?.json().catch(() => null) as Payload | null;
      if (response?.ok && payload?.data) {
        apply(payload.data);
        setLoaded(true);
      }
    })();
  }, []);

  async function save(next: boolean) {
    setBusy(true);
    setMessage("");
    const response = await fetch("/api/car-orders/form", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next, cars: rows }) }).catch(() => null);
    const payload = await response?.json().catch(() => null) as Payload | null;
    if (response?.ok && payload?.data) {
      apply(payload.data);
      setMessage(t("تم الحفظ", "Saved"));
    } else setMessage(payload?.error || t("تعذر الحفظ", "Couldn't save"));
    setBusy(false);
  }

  if (!loaded) return null;
  const link = `${origin}/order/${code}`;
  const copy = (value: string) => { void navigator.clipboard?.writeText(value).then(() => setMessage(t("تم نسخ الرابط", "Link copied"))).catch(() => setMessage(t("انسخ الرابط يدويًا", "Copy the link by hand"))); };
  // A car's own link opens the form with that car already chosen: it goes on that car's button on the website.
  const carLink = (car: CarItem) => `${link}?car=${encodeURIComponent(car.name)}${car.trim ? `&trim=${encodeURIComponent(car.trim)}` : ""}`;
  // A car counts once however many trims it has.
  const used = new Set(rows.map((row) => row.name.trim()).filter(Boolean)).size;
  const full = limit !== null && used >= limit;
  const change = (index: number, key: keyof Row, value: string) => setRows((current) => current.map((row, at) => (at === index ? { ...row, [key]: value } : row)));
  const column = (index: number, key: keyof Row, label: string, placeholder: string) => (
    <label className="car-order-field">
      <span>{label}</span>
      <input value={rows[index]![key]} placeholder={placeholder} onChange={(event) => change(index, key, event.target.value)} />
    </label>
  );

  return (
    <section className="car-form-card">
      <div className="car-form-head">
        <div>
          <h3>{t("نموذج الطلب", "Order form")}</h3>
          <p>{enabled ? t("ضع الرابط في زر «اطلب الآن» بموقعك أو في إعلاناتك، ويصلك الطلب هنا.", "Put the link on your website's order button or in your ads; requests arrive here.") : t("صفحة طلب جاهزة باسم معرضك، بدون برمجة.", "A ready-made order page in your showroom's name, no coding.")}</p>
        </div>
        <div className="car-form-link">
          <button type="button" className="btn" onClick={() => setOpen((current) => !current)}>{open ? t("إغلاق", "Close") : t(`سياراتي (${saved.length})`, `My cars (${saved.length})`)}</button>
          <button type="button" className={enabled ? "btn" : "primary-action"} disabled={busy} onClick={() => void save(!enabled)}>{enabled ? t("إيقاف النموذج", "Switch off") : t("تفعيل النموذج", "Switch on")}</button>
        </div>
      </div>
      {enabled && code ? (
        <div className="car-form-link">
          <code dir="ltr">{link}</code>
          <button type="button" className="primary-action" onClick={() => copy(link)}>{t("نسخ الرابط", "Copy link")}</button>
          <a className="btn" href={link} target="_blank" rel="noopener noreferrer">{t("معاينة", "Preview")}</a>
        </div>
      ) : null}
      {open ? (
        <div className="car-form-cars">
          <p>{t("سطر لكل سيارة وفئة. الألوان تفصل بينها بفاصلة. اترك القائمة فارغة ليكتب العميل السيارة بنفسه.", "One row per car and trim, colours separated by commas. Leave the list empty to let the customer type the car.")}</p>
          {limit !== null ? <p role="status" className={used > limit ? "car-form-over" : undefined}>{t(`السيارات: ${used} من ${limit} في باقتك`, `Cars: ${used} of ${limit} in your package`)}{used > limit ? t("، احذف الزائد أو رقِّ باقتك", ". Remove the extra ones or upgrade") : ""}</p> : null}
          {rows.map((row, index) => {
            const stored = saved.find((car) => car.name === row.name.trim() && car.trim === row.trim.trim());
            return (
              <div className="car-form-row" key={index}>
                {column(index, "name", t("السيارة", "Car"), t("تويوتا كامري 2026", "Toyota Camry 2026"))}
                {column(index, "trim", t("الفئة", "Trim"), "GLE")}
                {column(index, "price", t("السعر (ريال)", "Price (SAR)"), "118000")}
                {column(index, "colors", t("الألوان", "Colours"), t("أبيض، أسود، فضي", "White, Black"))}
                <div className="car-form-row-actions">
                  {enabled && code && stored ? <button type="button" className="btn" onClick={() => copy(carLink(stored))}>{t("نسخ رابط السيارة", "Copy car link")}</button> : null}
                  <button type="button" className="btn" onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>{t("حذف", "Remove")}</button>
                </div>
              </div>
            );
          })}
          <div className="car-form-link">
            {/* At the cap another trim of a listed car still fits, so the button stays and says what is left. */}
            <button type="button" className="btn" onClick={() => setRows((current) => [...current, { ...EMPTY_ROW }])}>{full ? t("+ إضافة فئة لسيارة موجودة", "+ Add a trim to a listed car") : t("+ إضافة سيارة", "+ Add a car")}</button>
            <button type="button" className="primary-action" disabled={busy} onClick={() => void save(enabled)}>{t("حفظ السيارات", "Save cars")}</button>
          </div>
        </div>
      ) : null}
      {message ? <small role="status">{message}</small> : null}
    </section>
  );
}
