"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CANCELLED_STATUS, DEFAULT_ORDER_STATUSES, PAYMENT_LABELS, PAYMENT_METHODS, SOLD_STATUS, type CarOrder, type PaymentMethod } from "../../../lib/car-order-types";
import CustomSelect from "../../components/CustomSelect";
import { formatDateTime } from "../../../lib/time";
import { useLanguage } from "../i18n";
import CarOrderFormCard from "./CarOrderFormCard";
import { carDetails } from "../../../lib/car-catalog";

const REFRESH_MS = 20_000;
const EMPTY_FORM = { customerName: "", customerPhone: "", car: "", trim: "", color: "", price: "", paymentMethod: "", orderNumber: "" };

type Payload = { ok?: boolean; error?: string; data?: { orders: CarOrder[]; employees: string[] | null } };

/** A car showroom's customer requests: by payment method, each with its status and sales employee. */
export default function CarOrders({ showReport, onOpenConversation, onRefreshData }: { showReport: boolean; onOpenConversation: (id: string) => void; onRefreshData: () => Promise<void> }) {
  const { t, language } = useLanguage();
  const [orders, setOrders] = useState<CarOrder[]>([]);
  // The names the owner may hand a customer to; null for everyone else.
  const [employees, setEmployees] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [payment, setPayment] = useState<"all" | PaymentMethod>("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/car-orders", { cache: "no-store" }).catch(() => null);
    const payload = await response?.json().catch(() => null) as Payload | null;
    if (response?.ok && payload?.data) {
      setOrders(payload.data.orders);
      setEmployees(payload.data.employees);
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const interval = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [load]);

  const paymentLabel = (value: PaymentMethod) => PAYMENT_LABELS[value][language === "en" ? "en" : "ar"];
  // The showroom's own system may use statuses of its own: they are offered next to ours.
  const statuses = useMemo(() => [...new Set([...DEFAULT_ORDER_STATUSES, ...orders.map((order) => order.status)])], [orders]);
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return orders.filter((order) => (payment === "all" || order.paymentMethod === payment)
      && (status === "all" || order.status === status)
      && (!query || [order.orderNumber, order.customerName, order.customerPhone, order.car, order.trim, order.color, order.assignee, order.city].join(" ").toLowerCase().includes(query)));
  }, [orders, payment, status, search]);

  const report = useMemo(() => {
    const names = [...new Set(orders.map((order) => order.assignee))].sort();
    return names.map((name) => {
      const mine = orders.filter((order) => order.assignee === name);
      const sold = mine.filter((order) => order.status === SOLD_STATUS);
      return { name, total: mine.length, sold: sold.length, byMethod: PAYMENT_METHODS.map((method) => sold.filter((order) => order.paymentMethod === method).length) };
    });
  }, [orders]);

  async function send(url: string, method: "POST" | "PATCH", body: unknown) {
    setError("");
    const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { ok?: boolean; error?: string } | null;
    if (!response?.ok || !payload?.ok) setError(payload?.error || t("تعذر الحفظ، حاول مجددًا", "Couldn't save; try again"));
    await load();
    return Boolean(response?.ok && payload?.ok);
  }

  async function assign(order: CarOrder, assignee: string) {
    await send(`/api/conversations/${encodeURIComponent(order.conversationId)}`, "PATCH", { assignee, status: "assigned" });
    await onRefreshData().catch(() => {});
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    if (await send("/api/car-orders", "POST", form)) {
      setForm(EMPTY_FORM);
      setAdding(false);
      await onRefreshData().catch(() => {});
    }
    setBusy(false);
  }

  const field = (key: keyof typeof EMPTY_FORM, label: string, placeholder: string, required = false) => (
    <label className="car-order-field">
      <span>{label}</span>
      <input value={form[key]} required={required} placeholder={placeholder} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </label>
  );

  return (
    <div className="car-orders">
      <div className="car-order-summary">
        {PAYMENT_METHODS.map((method) => {
          const mine = orders.filter((order) => order.paymentMethod === method);
          return (
            <button key={method} type="button" className="car-order-card" data-method={method} aria-pressed={payment === method} onClick={() => setPayment(payment === method ? "all" : method)}>
              <span>{t(`طلبات ${PAYMENT_LABELS[method].ar}`, `${PAYMENT_LABELS[method].en} requests`)}</span>
              <strong>{mine.length}</strong>
              <em>{t(`مفتوحة ${mine.filter((order) => order.status !== SOLD_STATUS && order.status !== CANCELLED_STATUS).length} · مباعة ${mine.filter((order) => order.status === SOLD_STATUS).length}`, `Open ${mine.filter((order) => order.status !== SOLD_STATUS && order.status !== CANCELLED_STATUS).length} · Sold ${mine.filter((order) => order.status === SOLD_STATUS).length}`)}</em>
            </button>
          );
        })}
      </div>

      {/* The owner's own link: only they get the employees' names, so that tells who this is. */}
      {employees ? <CarOrderFormCard /> : null}

      <section className="lead-table-panel">
        <div className="car-order-tools">
          <div className="pipeline-tabs" role="group" aria-label={t("طريقة الدفع", "Payment method")}>
            {(["all", ...PAYMENT_METHODS] as const).map((method) => (
              <button key={method} type="button" aria-pressed={payment === method} onClick={() => setPayment(method)}>
                {method === "all" ? t("كل الطلبات", "All requests") : paymentLabel(method)}
              </button>
            ))}
          </div>
          <CustomSelect ariaLabel={t("حالة الطلب", "Status")} value={status} onChange={setStatus} options={[{ value: "all", label: t("كل الحالات", "All statuses") }, ...statuses.map((item) => ({ value: item, label: item }))]} />
          <input className="car-order-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("ابحث بالاسم أو الجوال أو رقم الطلب", "Search name, phone or order number")} aria-label={t("بحث في الطلبات", "Search requests")} />
          <button type="button" className="primary-action" onClick={() => setAdding((current) => !current)}>{adding ? t("إغلاق", "Close") : t("+ إضافة طلب", "+ Add request")}</button>
        </div>

        {adding ? (
          <form className="car-order-form" onSubmit={add}>
            {field("customerName", t("اسم العميل", "Customer name"), t("مثال: محمد العتيبي", "e.g. Mohammed"))}
            {field("customerPhone", t("الجوال", "Phone"), "05XXXXXXXX", true)}
            {field("car", t("السيارة المطلوبة", "Car"), t("مثال: كامري 2026", "e.g. Camry 2026"))}
            {field("trim", t("الفئة", "Trim"), "GLE")}
            {field("color", t("اللون", "Colour"), t("أبيض", "White"))}
            {field("price", t("السعر", "Price"), "118000")}
            <div className="car-order-field">
              <span>{t("طريقة الدفع", "Payment method")}</span>
              <CustomSelect ariaLabel={t("طريقة الدفع", "Payment method")} value={form.paymentMethod} onChange={(value) => setForm({ ...form, paymentMethod: value })} options={[{ value: "", label: t("اختر", "Choose") }, ...PAYMENT_METHODS.map((method) => ({ value: method, label: paymentLabel(method) }))]} />
            </div>
            {field("orderNumber", t("رقم الطلب (اختياري)", "Order number (optional)"), "1247")}
            <button type="submit" className="primary-action" disabled={busy}>{busy ? t("جارٍ الحفظ", "Saving...") : t("حفظ الطلب", "Save request")}</button>
          </form>
        ) : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}

        <div className="lead-table-wrap">
          <table className="lead-table car-order-table">
            <thead>
              <tr>
                <th>{t("رقم الطلب", "Order")}</th>
                <th>{t("العميل", "Customer")}</th>
                <th>{t("السيارة", "Car")}</th>
                <th>{t("طريقة الدفع", "Payment")}</th>
                <th>{t("حالة الطلب", "Status")}</th>
                <th>{t("الموظف المسؤول", "Assignee")}</th>
                <th>{t("التاريخ", "Date")}</th>
                <th>{t("إجراء", "Action")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((order) => (
                <tr key={order.id}>
                  <td data-label={t("رقم الطلب", "Order")}>{order.orderNumber || "—"}</td>
                  <td data-label={t("العميل", "Customer")}><b>{order.customerName}</b><small dir="ltr">{order.customerPhone}</small>{order.city || order.email ? <small>{[order.city, order.email].filter(Boolean).join(" · ")}</small> : null}{order.notes ? <small className="car-order-note" title={order.notes}>{order.notes}</small> : null}</td>
                  <td data-label={t("السيارة", "Car")}><b>{order.car || "—"}</b>{carDetails(order) ? <small>{carDetails(order)}</small> : null}</td>
                  <td data-label={t("طريقة الدفع", "Payment")}><span className="car-order-method" data-method={order.paymentMethod || undefined}>{paymentLabel(order.paymentMethod)}</span></td>
                  <td data-label={t("حالة الطلب", "Status")}>
                    <CustomSelect className="lead-table-stage-select" ariaLabel={t("حالة الطلب", "Status")} value={order.status} onChange={(value) => void send(`/api/car-orders/${order.id}`, "PATCH", { status: value })} options={statuses.map((item) => ({ value: item, label: item }))} />
                  </td>
                  <td data-label={t("الموظف المسؤول", "Assignee")}>
                    {employees ? (
                      <CustomSelect className="lead-table-stage-select" ariaLabel={t("الموظف المسؤول", "Assignee")} value={order.assignee} onChange={(value) => { if (value) void assign(order, value); }} options={[{ value: "", label: t("بدون موظف", "Unassigned") }, ...[...new Set([...employees, order.assignee].filter(Boolean))].map((name) => ({ value: name, label: name }))]} />
                    ) : order.assignee || t("بدون موظف", "Unassigned")}
                  </td>
                  <td data-label={t("التاريخ", "Date")}>{formatDateTime(order.createdAt)}</td>
                  <td data-label={t("إجراء", "Action")}><button type="button" onClick={() => onOpenConversation(order.conversationId)}>{t("المحادثة", "Chat")}</button></td>
                </tr>
              ))}
              {shown.length === 0 ? (
                <tr><td colSpan={8}>{!loaded ? t("جارٍ التحميل...", "Loading...") : orders.length ? t("لا توجد طلبات بهذا التصنيف.", "No requests match.") : t("لا توجد طلبات بعد. أضف طلبًا، أو اربط نظام المعرض ليصلك الطلب تلقائيًا.", "No requests yet. Add one, or connect your showroom system.")}</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {showReport && orders.length ? (
        <section className="lead-table-panel">
          <div className="lead-table-head">
            <h3>{t("تقرير المبيعات حسب الموظف", "Sales by employee")}</h3>
          </div>
          <div className="lead-table-wrap">
            <table className="lead-table">
              <thead>
                <tr>
                  <th>{t("الموظف", "Employee")}</th>
                  <th>{t("الطلبات", "Requests")}</th>
                  <th>{t("المباعة", "Sold")}</th>
                  {PAYMENT_METHODS.map((method) => <th key={method}>{t(`مبيعات ${PAYMENT_LABELS[method].ar}`, `${PAYMENT_LABELS[method].en} sales`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {report.map((row) => (
                  <tr key={row.name || "none"}>
                    <td data-label={t("الموظف", "Employee")}><b>{row.name || t("بدون موظف", "Unassigned")}</b></td>
                    <td data-label={t("الطلبات", "Requests")}>{row.total}</td>
                    <td data-label={t("المباعة", "Sold")}>{row.sold}</td>
                    {PAYMENT_METHODS.map((method, index) => <td key={method} data-label={PAYMENT_LABELS[method].ar}>{row.byMethod[index]}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
