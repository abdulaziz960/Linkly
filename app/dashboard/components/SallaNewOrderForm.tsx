"use client";

import { formatNumber } from "../../../lib/format";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n";
import CustomSelect from "../../components/CustomSelect";
import { choiceLabel, missingOptions, unitPrice, type OptionChoice, type SallaProduct as Product } from "../../../lib/salla-product-options";

/** One order line: a product with its chosen options (the same product with other options is another line). */
type Line = { key: string; product: Product; choice: OptionChoice; quantity: number };
type Pending = { product: Product; choice: OptionChoice };

function lineKey(productId: string, choice: OptionChoice): string {
  return [productId, ...Object.keys(choice).sort().map((optionId) => `${optionId}=${[...choice[optionId]].sort().join("+")}`)].join("|");
}
type Branch = { id: string; name: string };
type Created = { id: string; reference: string; customerUrl: string; whatsapp: { sent: boolean; reason: string } | null };

const METHODS = ["mada", "credit_card", "bank", "cod"] as const;

/** Creates an order in Salla for a customer; the customer pays through Salla's payment link. */
export default function SallaNewOrderForm({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useLanguage();
  const [customer, setCustomer] = useState({ name: "", mobile: "", email: "" });
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [searching, setSearching] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [loadingId, setLoadingId] = useState("");
  const [methods, setMethods] = useState<string[]>(["mada", "credit_card"]);
  const [delivery, setDelivery] = useState<"none" | "pickup">("none");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [coupon, setCoupon] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);
  const [sendWhatsApp, setSendWhatsApp] = useState(true);

  const methodLabel: Record<string, string> = {
    mada: t("مدى", "Mada"),
    credit_card: t("بطاقة ائتمانية", "Credit card"),
    bank: t("تحويل بنكي", "Bank transfer"),
    cod: t("الدفع عند الاستلام", "Cash on delivery")
  };

  useEffect(() => {
    fetch("/api/store-integrations/salla/orders/new", { cache: "no-store" })
      .then((response) => response.json())
      .then((result: { ok?: boolean; data?: { branches: Branch[] } }) => {
        if (result?.ok && result.data) setBranches(result.data.branches);
      })
      .catch(() => null);
  }, []);

  async function search() {
    setSearching(true);
    setError("");
    try {
      const response = await fetch(`/api/store-integrations/salla/catalog-search?q=${encodeURIComponent(query)}`, { cache: "no-store" });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { products: Product[] } } | null;
      if (!response.ok || !result?.ok || !result.data) setError(result?.error || t("تعذر جلب المنتجات", "Could not load the products"));
      else setResults(result.data.products);
    } catch {
      setError(t("تعذر الاتصال بالخادم", "Could not reach the server"));
    } finally {
      setSearching(false);
    }
  }

  function addLine(product: Product, choice: OptionChoice) {
    const key = lineKey(product.id, choice);
    setLines((current) => (current.some((line) => line.key === key) ? current.map((line) => (line.key === key ? { ...line, quantity: line.quantity + 1 } : line)) : [...current, { key, product, choice, quantity: 1 }]));
  }

  /** Reads the product's options (size, color...) from Salla; a product with options waits for the choice before it is added. */
  async function pickProduct(product: Product) {
    setLoadingId(product.id);
    setError("");
    try {
      const response = await fetch(`/api/store-integrations/salla/catalog-search?id=${encodeURIComponent(product.id)}`, { cache: "no-store" });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { product: Product } } | null;
      if (!response.ok || !result?.ok || !result.data?.product) {
        setError(result?.error || t("تعذر جلب خيارات المنتج من سلة", "Could not load the product's options from Salla"));
        return;
      }
      const detail = result.data.product;
      if (detail.options.length) setPending({ product: detail, choice: {} });
      else {
        setPending(null);
        addLine(detail, {});
      }
    } catch {
      setError(t("تعذر الاتصال بالخادم", "Could not reach the server"));
    } finally {
      setLoadingId("");
    }
  }

  function choose(optionId: string, valueIds: string[]) {
    setPending((current) => (current ? { ...current, choice: { ...current.choice, [optionId]: valueIds } } : current));
  }

  function addPending() {
    if (!pending || missingOptions(pending.product, pending.choice).length) return;
    const choice = Object.fromEntries(Object.entries(pending.choice).filter(([, valueIds]) => valueIds.length));
    addLine(pending.product, choice);
    setPending(null);
  }

  const total = lines.reduce((sum, line) => sum + unitPrice(line.product, line.choice) * line.quantity, 0);
  const pendingMissing = pending ? missingOptions(pending.product, pending.choice) : [];

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/store-integrations/salla/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customer, products: lines.map((line) => ({ id: line.product.id, quantity: line.quantity, options: line.choice })), acceptedMethods: methods, delivery: { method: delivery, branchId }, couponCode: coupon, sendWhatsApp })
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; data?: Created } | null;
      if (!response.ok || !result?.ok || !result.data) {
        setError(result?.error || t("تعذر إنشاء الطلب", "Could not create the order"));
        return;
      }
      setCreated(result.data);
      onCreated();
    } catch {
      setError(t("تعذر الاتصال بالخادم", "Could not reach the server"));
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div className="shipment-form">
        <b className="store-order-ok">{t(`تم إنشاء الطلب #${created.reference} في سلة.`, `Order #${created.reference} created in Salla.`)}</b>
        {created.whatsapp ? (
          created.whatsapp.sent
            ? <span className="store-order-ok">{t("أُرسل رابط الدفع للعميل على واتساب.", "The payment link was sent to the customer on WhatsApp.")}</span>
            : <span className="store-orders-error">{created.whatsapp.reason === "window-expired"
              ? t("لم يُرسل الرابط تلقائيًا: انتهت نافذة الـ24 ساعة لهذا العميل. انسخه وأرسله بقالب معتمد أو بعد أن يراسلك.", "The link was not sent automatically: this customer's 24-hour window has expired. Copy it and send it with an approved template or once they message you.")
              : created.whatsapp.reason === "no-conversation"
                ? t("لم يُرسل الرابط تلقائيًا: لا توجد محادثة واتساب سابقة مع هذا الرقم. انسخ الرابط وأرسله للعميل.", "The link was not sent automatically: there is no earlier WhatsApp conversation with this number. Copy it and send it to the customer.")
                : t("تعذر إرسال الرابط على واتساب. انسخه وأرسله للعميل.", "Could not send the link on WhatsApp. Copy it and send it to the customer.")}</span>
        ) : null}
        {created.customerUrl ? (
          <>
            <span className="store-orders-hint">{t("رابط الطلب والدفع لدى العميل:", "The customer's order and payment link:")}</span>
            <input readOnly dir="ltr" value={created.customerUrl} onFocus={(event) => event.currentTarget.select()} />
            <div className="store-order-actions">
              <button type="button" className="primary-action" onClick={() => { void navigator.clipboard?.writeText(created.customerUrl).then(() => setCopied(true)).catch(() => null); }}>{copied ? t("تم النسخ", "Copied") : t("نسخ الرابط", "Copy link")}</button>
            </div>
          </>
        ) : <span>{t("لم ترجع سلة رابط الدفع، افتح الطلب من لوحة سلة.", "Salla did not return a payment link; open the order in Salla.")}</span>}
        <button type="button" className="soft-action" onClick={onClose}>{t("إغلاق", "Close")}</button>
      </div>
    );
  }

  return (
    <div className="shipment-form">
      <b>{t("طلب جديد في سلة", "New Salla order")}</b>
      <div className="shipment-grid">
        <label>{t("اسم العميل", "Customer name")}<input value={customer.name} onChange={(event) => setCustomer({ ...customer, name: event.target.value })} /></label>
        <label>{t("الجوال (مع الرمز، مثل 966500000000)", "Mobile (with country code)")}<input dir="ltr" value={customer.mobile} onChange={(event) => setCustomer({ ...customer, mobile: event.target.value })} /></label>
        <label>{t("البريد الإلكتروني", "Email")}<input dir="ltr" value={customer.email} onChange={(event) => setCustomer({ ...customer, email: event.target.value })} /></label>
      </div>

      <label>
        {t("ابحث عن منتج", "Search for a product")}
        <span style={{ display: "flex", gap: 8 }}>
          <input style={{ flex: 1 }} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void search(); } }} />
          <button type="button" className="soft-action" disabled={searching} onClick={() => void search()}>{searching ? t("جارٍ البحث...", "Searching...") : t("بحث", "Search")}</button>
        </span>
      </label>
      {results.length ? (
        <div className="new-order-results">
          {results.map((product) => (
            <button type="button" key={product.id} disabled={Boolean(loadingId)} onClick={() => void pickProduct(product)}>
              <span>{product.name}</span>
              <small>{loadingId === product.id ? t("جارٍ جلب الخيارات...", "Loading options...") : product.price ? `${formatNumber(product.price)} ${product.currency}` : ""}</small>
            </button>
          ))}
        </div>
      ) : null}

      {pending ? (
        <fieldset className="new-order-options">
          <legend>{t(`اختر خيارات «${pending.product.name}»`, `Choose the options of “${pending.product.name}”`)}</legend>
          {pending.product.options.map((option) => {
            const chosen = pending.choice[option.id] ?? [];
            const title = `${option.name}${option.required ? " *" : ` ${t("(اختياري)", "(optional)")}`}`;
            return option.type === "radio" ? (
              <label key={option.id}>
                {title}
                <CustomSelect value={chosen[0] ?? ""} onChange={(value) => choose(option.id, value ? [value] : [])} options={[{ value: "", label: t(`اختر ${option.name}`, `Choose ${option.name}`) }, ...option.values.map((value) => ({ value: value.id, label: value.price ? `${value.name} (+${formatNumber(value.price)})` : value.name }))]} />
              </label>
            ) : (
              <div key={option.id} className="new-order-option-checks">
                <span>{title}</span>
                {option.values.map((value) => (
                  <label key={value.id} className="shipment-confirm">
                    <input type="checkbox" checked={chosen.includes(value.id)} onChange={(event) => choose(option.id, event.target.checked ? [...chosen, value.id] : chosen.filter((id) => id !== value.id))} />
                    {value.price ? `${value.name} (+${formatNumber(value.price)})` : value.name}
                  </label>
                ))}
              </div>
            );
          })}
          <small>{t("السعر التقريبي للقطعة:", "Approximate unit price:")} {formatNumber(unitPrice(pending.product, pending.choice))} {pending.product.currency}</small>
          {pendingMissing.length ? <span className="store-orders-hint">{t(`اختر: ${pendingMissing.map((option) => option.name).join("، ")}`, `Choose: ${pendingMissing.map((option) => option.name).join(", ")}`)}</span> : null}
          <div className="store-order-actions">
            <button type="button" className="primary-action" disabled={pendingMissing.length > 0} onClick={addPending}>{t("أضف للطلب", "Add to order")}</button>
            <button type="button" className="soft-action" onClick={() => setPending(null)}>{t("إلغاء", "Cancel")}</button>
          </div>
        </fieldset>
      ) : null}

      {lines.length ? (
        <div className="new-order-lines">
          {lines.map((line) => (
            <div key={line.key}>
              <span>
                {line.product.name}
                {Object.keys(line.choice).length ? <small className="new-order-line-options">{choiceLabel(line.product, line.choice)}</small> : null}
              </span>
              <input type="number" min={1} max={999} dir="ltr" value={line.quantity} onChange={(event) => setLines((current) => current.map((item) => (item.key === line.key ? { ...item, quantity: Math.max(1, Math.floor(Number(event.target.value)) || 1) } : item)))} />
              <button type="button" className="soft-action" onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}>{t("حذف", "Remove")}</button>
            </div>
          ))}
          <small>{t("المجموع التقريبي قبل الضريبة والشحن:", "Approximate total before tax and shipping:")} {formatNumber(total)}</small>
        </div>
      ) : null}

      <fieldset className="new-order-methods">
        <legend>{t("طرق الدفع المتاحة للعميل", "Payment methods offered to the customer")}</legend>
        {METHODS.map((method) => (
          <label key={method} className="shipment-confirm">
            <input type="checkbox" checked={methods.includes(method)} onChange={(event) => setMethods((current) => (event.target.checked ? [...current, method] : current.filter((item) => item !== method)))} />
            {methodLabel[method]}
          </label>
        ))}
      </fieldset>

      <label>
        {t("التوصيل", "Delivery")}
        <CustomSelect value={delivery} onChange={(value) => setDelivery(value as "none" | "pickup")} options={[{ value: "none", label: t("بدون توصيل الآن (يُحدَّد لاحقًا من سلة)", "No delivery yet (set later in Salla)") }, { value: "pickup", label: t("استلام من الفرع", "Pickup from a branch") }]} />
      </label>
      {delivery === "pickup" ? (
        <label>
          {t("الفرع", "Branch")}
          <CustomSelect value={branchId} onChange={setBranchId} options={[{ value: "", label: t("اختر الفرع", "Choose a branch") }, ...branches.map((branch) => ({ value: branch.id, label: branch.name }))]} />
        </label>
      ) : null}
      <label className="shipment-confirm">
        <input type="checkbox" checked={sendWhatsApp} onChange={(event) => setSendWhatsApp(event.target.checked)} />
        {t("أرسل رابط الدفع للعميل تلقائيًا على واتساب (يتطلب محادثة سابقة خلال آخر 24 ساعة)", "Send the payment link to the customer on WhatsApp automatically (needs a conversation within the last 24 hours)")}
      </label>
      <label>{t("كود الخصم (اختياري)", "Coupon code (optional)")}<input dir="ltr" value={coupon} onChange={(event) => setCoupon(event.target.value)} /></label>
      <span className="store-orders-hint">{t("يُنشأ الطلب بحالة «بانتظار الدفع» ويدفعه العميل من رابط سلة. التوصيل للعنوان يلزم تحديده من سلة أو عبر «تعديل العنوان والمستلم» بعد إنشاء الطلب.", "The order is created as pending payment and the customer pays through Salla's link. Home delivery has to be set in Salla or with “Edit address & recipient” after creating the order.")}</span>
      {error ? <span className="store-orders-error">{error}</span> : null}
      <div className="store-order-actions">
        <button type="button" className="primary-action" disabled={busy || !lines.length || !methods.length || Boolean(pending)} onClick={() => void submit()}>{busy ? t("جارٍ الإنشاء...", "Creating...") : t("إنشاء الطلب", "Create order")}</button>
        <button type="button" className="soft-action" disabled={busy} onClick={onClose}>{t("إلغاء", "Cancel")}</button>
      </div>
    </div>
  );
}
