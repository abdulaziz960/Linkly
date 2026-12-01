"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_ORDER_STATUSES, PAYMENT_LABELS, type CarOrder } from "../../../lib/car-order-types";
import CustomSelect from "../../components/CustomSelect";
import { carDetails } from "../../../lib/car-catalog";
import { useLanguage } from "../i18n";

const REFRESH_MS = 20_000;

/** The requests of the customer in the open chat (car showrooms): their status is changed where the work happens. */
export default function CustomerCarOrders({ conversationId }: { conversationId: string }) {
  const { t, language } = useLanguage();
  const [orders, setOrders] = useState<CarOrder[] | null>(null);
  const [statuses, setStatuses] = useState<string[]>(DEFAULT_ORDER_STATUSES);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/car-orders", { cache: "no-store" }).catch(() => null);
    const payload = await response?.json().catch(() => null) as { data?: { orders: CarOrder[] } } | null;
    if (!response?.ok || !payload?.data) return;
    setOrders(payload.data.orders.filter((order) => order.conversationId === conversationId));
    setStatuses([...new Set([...DEFAULT_ORDER_STATUSES, ...payload.data.orders.map((order) => order.status)])]);
  }, [conversationId]);

  useEffect(() => {
    setOrders(null);
    setError("");
    void load();
    const interval = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [load]);

  async function change(order: CarOrder, status: string) {
    setError("");
    const response = await fetch(`/api/car-orders/${order.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }).catch(() => null);
    if (!response?.ok) setError(t("تعذر حفظ الحالة، حاول مجددًا", "Couldn't save the status; try again"));
    await load();
  }

  // Nothing to show to someone without the requests section.
  if (!orders) return null;
  return (
    <section className="side-source car-side-orders" aria-label={t("طلبات العميل", "Customer requests")}>
      <h3 className="side-title">{t("طلبات العميل", "Customer requests")}</h3>
      {orders.map((order) => (
        <div key={order.id} className="car-side-order">
          <b>{order.car || t("طلب", "Request")}</b>
          <small>{[order.orderNumber ? `#${order.orderNumber}` : "", PAYMENT_LABELS[order.paymentMethod][language === "en" ? "en" : "ar"]].filter(Boolean).join(" · ")}</small>
          {carDetails(order) ? <small>{carDetails(order)}</small> : null}
          {order.city ? <small>{order.city}</small> : null}
          {order.notes ? <small>{order.notes}</small> : null}
          <CustomSelect ariaLabel={t("حالة الطلب", "Status")} value={order.status} onChange={(value) => void change(order, value)} options={statuses.map((item) => ({ value: item, label: item }))} />
        </div>
      ))}
      {orders.length === 0 ? <p className="muted-copy">{t("لا توجد طلبات لهذا العميل.", "No requests for this customer.")}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </section>
  );
}
