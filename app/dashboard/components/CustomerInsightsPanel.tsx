"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useLanguage } from "../i18n";
import CustomSelect from "../../components/CustomSelect";

type Segment = "new" | "active" | "regular" | "declining" | "stopped";
type Customer = { phone: string; name: string; orders: number; average: number; spent: number; favorite: string; daysSince: number; segment: Segment; tier: "bronze" | "silver" | "gold"; birthday: { month: number; day: number } | null };
type Settings = {
  templateName: string; stoppedDays: number;
  welcome: { enabled: boolean; text: string };
  winback: { enabled: boolean; percent: number; validDays: number; text: string };
  birthday: { enabled: boolean; percent: number; validDays: number; text: string };
  tiers: { enabled: boolean; silverOrders: number; goldOrders: number; silverPercent: number; goldPercent: number };
  quiet: { enabled: boolean; from: string; to: string; percent: number; text: string };
  rating: { enabled: boolean; afterMinutes: number; googleUrl: string; enabledAt: string };
  weekly: { enabled: boolean; ownerPhone: string };
};
type Data = {
  settings: Settings;
  counts: Record<Segment, number>;
  monthly: Array<{ month: string; newCustomers: number; returning: number }>;
  ratings: { count: number; average: number; low: number };
  winback: { sent: number; returned: number; revenue: number };
  whatsapp: string;
  customers: Customer[];
};
type Section = "customers" | "messages" | "tables";

/** Who the WhatsApp customers are, the messages that bring them back, and the QR codes for dine-in tables. */
export default function CustomerInsightsPanel() {
  const { t } = useLanguage();
  const [data, setData] = useState<Data | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [templates, setTemplates] = useState<string[]>([]);
  const [section, setSection] = useState<Section>("customers");
  const [filter, setFilter] = useState<Segment | "all">("all");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tableCount, setTableCount] = useState(6);
  const [codes, setCodes] = useState<Array<{ table: number; image: string }>>([]);

  async function load() {
    const result = (await fetch("/api/catalog/insights", { cache: "no-store" }).then((response) => response.json()).catch(() => null)) as { ok?: boolean; data?: Data } | null;
    if (result?.ok && result.data) {
      setData(result.data);
      setSettings(result.data.settings);
    }
  }

  useEffect(() => {
    void load();
    fetch("/api/templates")
      .then((response) => response.json())
      .then((result: { ok?: boolean; data?: Array<{ name: string; status?: string; message?: string }> }) => {
        if (result?.ok) setTemplates((result.data || []).filter((item) => item.status === "معتمد" && new Set((item.message || "").match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g)).size === 1).map((item) => item.name));
      })
      .catch(() => null);
  }, []);

  if (!data || !settings) return null;

  const segments: Record<Segment, string> = { regular: t("دائم", "Regular"), active: t("نشط", "Active"), new: t("جديد", "New"), declining: t("قلّت طلباته", "Slowing down"), stopped: t("توقف", "Stopped") };
  const tiers = { bronze: t("برونزي", "Bronze"), silver: t("فضي", "Silver"), gold: t("ذهبي", "Gold") };
  const set = <K extends keyof Settings>(key: K, patch: Partial<Settings[K]>) => setSettings({ ...settings, [key]: { ...(settings[key] as object), ...patch } });

  async function save() {
    setBusy(true);
    setNote(null);
    const response = await fetch("/api/catalog/insights", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) }).catch(() => null);
    const result = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; data?: Settings } | null;
    if (result?.ok && result.data) {
      setSettings(result.data);
      setNote({ ok: true, text: t("تم الحفظ.", "Saved.") });
    } else setNote({ ok: false, text: result?.error || t("تعذر الحفظ", "Could not save") });
    setBusy(false);
  }

  async function saveBirthday(phone: string, value: string) {
    const [, month, day] = value.split("-").map(Number);
    await fetch("/api/catalog/insights", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone, month: month || 0, day: day || 0 }) }).catch(() => null);
    await load();
  }

  async function makeCodes() {
    const list = [];
    for (let table = 1; table <= Math.min(100, Math.max(1, tableCount)); table += 1) {
      list.push({ table, image: await QRCode.toDataURL(`https://wa.me/${data!.whatsapp}?text=${encodeURIComponent(`طلب من طاولة ${table}`)}`, { width: 360, margin: 2 }) });
    }
    setCodes(list);
  }

  const shown = data.customers.filter((customer) => filter === "all" || customer.segment === filter);
  const numberInput = (value: number, onChange: (next: number) => void) => <input type="number" dir="ltr" value={value} onChange={(event) => onChange(Number(event.target.value))} />;
  const messageBox = (value: string, onChange: (next: string) => void) => <textarea rows={2} value={value} onChange={(event) => onChange(event.target.value)} />;
  const toggle = (checked: boolean, onChange: (next: boolean) => void, label: string) => (
    <label className="loyalty-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>
  );
  const sections: Array<[Section, string]> = [["customers", t("العملاء", "Customers")], ["messages", t("الرسائل التلقائية", "Automatic messages")], ["tables", t("طلب من الطاولة", "Table ordering")]];

  return (
    <section className="loyalty-panel">
      <div className="pipeline-tabs" role="tablist" style={{ marginTop: 0, flexWrap: "wrap" }}>
        {sections.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={section === key} onClick={() => setSection(key)}>{label}</button>)}
      </div>

      {section === "customers" ? (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {(Object.keys(segments) as Segment[]).map((key) => (
              <button key={key} type="button" className={filter === key ? "primary-action" : "soft-action"} style={{ minWidth: 130 }} onClick={() => setFilter(filter === key ? "all" : key)}>
                {segments[key]} · {data.counts[key]}
              </button>
            ))}
          </div>
          <div className="loyalty-card">
            <h3>{t("خلاصة", "At a glance")}</h3>
            <p>{t("استرجعنا", "Won back")} <strong>{data.winback.returned}</strong> {t("من", "of")} {data.winback.sent} {t("رسالة «اشتقنا لك»، بمبيعات", "“we miss you” messages, with sales of")} <strong>{data.winback.revenue}</strong> {t("ر.س", "SAR")}.</p>
            <p>{t("تقييم الطلبات", "Order rating")}: <strong>{data.ratings.count ? `${data.ratings.average} / 5` : "—"}</strong> ({data.ratings.count} {t("تقييم", "ratings")}، {data.ratings.low} {t("غير راضٍ", "unhappy")})</p>
            <table className="data-table"><thead><tr><th>{t("الشهر", "Month")}</th><th>{t("جدد", "New")}</th><th>{t("عائدون", "Returning")}</th></tr></thead>
              <tbody>{data.monthly.map((row) => <tr key={row.month}><td><bdi dir="ltr">{row.month}</bdi></td><td>{row.newCustomers}</td><td>{row.returning}</td></tr>)}</tbody></table>
          </div>
          <div className="loyalty-card" style={{ overflowX: "auto" }}>
            <h3>{t("ملفات العملاء", "Customer files")}</h3>
            {!shown.length ? <p className="muted-copy">{t("تظهر هنا بيانات من دفع طلبه أو اكتمل من طلبات واتساب.", "Customers with a paid or completed WhatsApp order appear here.")}</p> : (
              <table className="data-table">
                <thead><tr><th>{t("العميل", "Customer")}</th><th>{t("التصنيف", "Segment")}</th><th>{t("الطلبات", "Orders")}</th><th>{t("متوسط الفاتورة", "Average")}</th><th>{t("المفضّل", "Favourite")}</th><th>{t("آخر طلب", "Last order")}</th><th>{t("المستوى", "Tier")}</th><th>{t("الميلاد", "Birthday")}</th></tr></thead>
                <tbody>{shown.map((customer) => (
                  <tr key={customer.phone}>
                    <td>{customer.name || "—"}<br /><small dir="ltr">{customer.phone}</small></td>
                    <td>{segments[customer.segment]}</td>
                    <td>{customer.orders}</td>
                    <td>{customer.average}</td>
                    <td>{customer.favorite}</td>
                    <td>{t(`قبل ${customer.daysSince} يوم`, `${customer.daysSince} days ago`)}</td>
                    <td>{tiers[customer.tier]}</td>
                    <td><input type="date" aria-label={t("تاريخ الميلاد", "Birthday")} defaultValue={customer.birthday ? `2000-${String(customer.birthday.month).padStart(2, "0")}-${String(customer.birthday.day).padStart(2, "0")}` : ""} onBlur={(event) => { if (event.target.value !== event.target.defaultValue) void saveBirthday(customer.phone, event.target.value); }} /></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </>
      ) : section === "messages" ? (
        <>
          <div className="loyalty-card">
            <h3>{t("القالب خارج 24 ساعة", "Template outside 24 hours")}</h3>
            <p className="muted-copy">{t("العميل الذي راسلك خلال 24 ساعة تصله الرسالة كما هي، وغيره يحتاج قالبًا معتمدًا بمتغير واحد {{1}} (فئة تسويقية لأن فيها عروضًا). بدون قالب تنتظر الرسالة حتى تختاره أو يراسلك العميل.", "Customers who wrote in the last 24 hours get the message as written; others need an approved one-variable {{1}} template (marketing category, since these carry offers).")}</p>
            <CustomSelect value={settings.templateName} onChange={(value) => setSettings({ ...settings, templateName: value })} options={[{ value: "", label: t("اختر قالبًا", "Choose a template") }, ...templates.map((name) => ({ value: name, label: name }))]} />
          </div>
          <div className="loyalty-card">
            {toggle(settings.winback.enabled, (enabled) => set("winback", { enabled }), t("«اشتقنا لك» لمن قلّت طلباته أو توقف", "“We miss you” to customers slowing down or gone"))}
            {messageBox(settings.winback.text, (text) => set("winback", { text }))}
            <div className="loyalty-grid">
              <label>{t("الخصم %", "Discount %")}{numberInput(settings.winback.percent, (percent) => set("winback", { percent }))}</label>
              <label>{t("صلاحية الكود (يوم)", "Code valid (days)")}{numberInput(settings.winback.validDays, (validDays) => set("winback", { validDays }))}</label>
              <label>{t("يعتبر متوقفًا بعد (يوم)", "Counts as stopped after (days)")}{numberInput(settings.stoppedDays, (stoppedDays) => setSettings({ ...settings, stoppedDays }))}</label>
            </div>
          </div>
          <div className="loyalty-card">
            {toggle(settings.welcome.enabled, (enabled) => set("welcome", { enabled }), t("ترحيب بعد أول طلب", "Welcome after the first order"))}
            {messageBox(settings.welcome.text, (text) => set("welcome", { text }))}
          </div>
          <div className="loyalty-card">
            {toggle(settings.birthday.enabled, (enabled) => set("birthday", { enabled }), t("هدية يوم الميلاد (سجّل التاريخ من ملفات العملاء)", "Birthday gift (enter dates in customer files)"))}
            {messageBox(settings.birthday.text, (text) => set("birthday", { text }))}
            <div className="loyalty-grid">
              <label>{t("الخصم %", "Discount %")}{numberInput(settings.birthday.percent, (percent) => set("birthday", { percent }))}</label>
              <label>{t("صلاحية الكود (يوم)", "Code valid (days)")}{numberInput(settings.birthday.validDays, (validDays) => set("birthday", { validDays }))}</label>
            </div>
          </div>
          <div className="loyalty-card">
            {toggle(settings.tiers.enabled, (enabled) => set("tiers", { enabled }), t("مستويات الولاء (فضي وذهبي)", "Loyalty tiers (silver and gold)"))}
            <div className="loyalty-grid">
              <label>{t("طلبات الفضي", "Orders for silver")}{numberInput(settings.tiers.silverOrders, (silverOrders) => set("tiers", { silverOrders }))}</label>
              <label>{t("خصم الفضي %", "Silver discount %")}{numberInput(settings.tiers.silverPercent, (silverPercent) => set("tiers", { silverPercent }))}</label>
              <label>{t("طلبات الذهبي", "Orders for gold")}{numberInput(settings.tiers.goldOrders, (goldOrders) => set("tiers", { goldOrders }))}</label>
              <label>{t("خصم الذهبي %", "Gold discount %")}{numberInput(settings.tiers.goldPercent, (goldPercent) => set("tiers", { goldPercent }))}</label>
            </div>
          </div>
          <div className="loyalty-card">
            {toggle(settings.quiet.enabled, (enabled) => set("quiet", { enabled }), t("عرض ساعات الهدوء (للدائمين، مرة كل أسبوعين)", "Quiet-hours offer (regulars, once a fortnight)"))}
            {messageBox(settings.quiet.text, (text) => set("quiet", { text }))}
            <div className="loyalty-grid">
              <label>{t("من", "From")}<input type="time" value={settings.quiet.from} onChange={(event) => set("quiet", { from: event.target.value })} /></label>
              <label>{t("إلى", "To")}<input type="time" value={settings.quiet.to} onChange={(event) => set("quiet", { to: event.target.value })} /></label>
              <label>{t("الخصم %", "Discount %")}{numberInput(settings.quiet.percent, (percent) => set("quiet", { percent }))}</label>
            </div>
          </div>
          <div className="loyalty-card">
            {toggle(settings.rating.enabled, (enabled) => set("rating", { enabled }), t("تقييم بعد الطلب: الراضي يُوجَّه إلى قوقل، وغير الراضي يصلك تنبيهه", "Rating after the order: happy customers go to Google, unhappy ones alert you"))}
            <div className="loyalty-grid">
              <label>{t("يُسأل بعد (دقيقة)", "Ask after (minutes)")}{numberInput(settings.rating.afterMinutes, (afterMinutes) => set("rating", { afterMinutes }))}</label>
              <label>{t("رابط تقييم قوقل", "Google review link")}<input type="url" dir="ltr" placeholder="https://g.page/r/..." value={settings.rating.googleUrl} onChange={(event) => set("rating", { googleUrl: event.target.value })} /></label>
            </div>
          </div>
          <div className="loyalty-card">
            {toggle(settings.weekly.enabled, (enabled) => set("weekly", { enabled }), t("ملخص أسبوعي صباح الأحد (إشعار، وواتساب إن كتبت رقمك)", "Weekly summary on Sunday morning (push, and WhatsApp if you give a number)"))}
            <label>{t("رقم واتساب المالك", "Owner's WhatsApp number")}<input type="tel" dir="ltr" placeholder="9665XXXXXXXX" value={settings.weekly.ownerPhone} onChange={(event) => set("weekly", { ownerPhone: event.target.value })} /></label>
          </div>
          <div>
            <button type="button" className="primary-action" disabled={busy} onClick={() => void save()}>{busy ? t("جارٍ الحفظ...", "Saving...") : t("حفظ", "Save")}</button>
            {note ? <p className={note.ok ? "muted-copy" : "form-error"}>{note.text}</p> : null}
          </div>
        </>
      ) : (
        <div className="loyalty-card">
          <h3>{t("QR لكل طاولة", "A QR code per table")}</h3>
          <p className="muted-copy">{t("يمسح العميل الرمز فيفتح واتساب برسالة «طلب من طاولة»، يظهر له المنيو، ويصلك الطلب برقم الطاولة.", "The guest scans, WhatsApp opens with the table message, the menu appears and the order arrives with the table number.")}</p>
          {!data.whatsapp ? <p className="form-error">{t("اربط رقم واتساب أولًا.", "Connect a WhatsApp number first.")}</p> : (
            <>
              <label>{t("عدد الطاولات", "Number of tables")}{numberInput(tableCount, setTableCount)}</label>
              <button type="button" className="primary-action" onClick={() => void makeCodes()}>{t("إنشاء الرموز", "Create the codes")}</button>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 12 }}>
                {codes.map((code) => (
                  <a key={code.table} href={code.image} download={`table-${code.table}.png`} style={{ textAlign: "center" }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={code.image} alt={`${t("طاولة", "Table")} ${code.table}`} style={{ width: "100%", borderRadius: 8 }} />
                    <strong>{t("طاولة", "Table")} {code.table}</strong>
                  </a>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
