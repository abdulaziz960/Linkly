"use client";

import { formatNumber } from "../../../lib/format";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n";
import CustomSelect from "../../components/CustomSelect";
import SallaShipmentForm from "./SallaShipmentForm";
import SallaOrderEditForm from "./SallaOrderEditForm";
import SallaNewOrderForm from "./SallaNewOrderForm";

type Order = { id: string; reference: string; statusSlug: string; statusLabel: string; customerName: string; customerPhone: string; total: number; currency: string; trackingNumber?: string; shippingCompany?: string };
type Status = { slug: string; label: string };

/** Recent Salla orders with a status switcher; Salla then notifies the customer on WhatsApp through the order notifications. */
export default function SallaOrdersPanel() {
  const { t } = useLanguage();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState("");
  const [creating, setCreating] = useState(false);
  const [panel, setPanel] = useState<{ id: string; kind: "ship" | "edit" } | null>(null);
  const [note, setNote] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/store-integrations/salla/orders", { cache: "no-store" });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { orders: Order[]; statuses: Status[] } } | null;
      if (!response.ok || !result?.ok || !result.data) {
        setError(result?.error || t("تعذر جلب الطلبات", "Could not load the orders"));
        return;
      }
      setOrders(result.data.orders);
      setStatuses(result.data.statuses);
    } catch {
      setError(t("تعذر الاتصال بالخادم", "Could not reach the server"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function apply(order: Order) {
    const status = choice[order.id];
    if (!status || status === order.statusSlug) return;
    setBusyId(order.id);
    setNote(null);
    try {
      const response = await fetch(`/api/store-integrations/salla/orders/${encodeURIComponent(order.id)}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, reference: order.reference })
      });
      const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; notified?: string } | null;
      if (!response.ok || !result?.ok) {
        setNote({ id: order.id, ok: false, text: result?.error || t("تعذر تغيير الحالة", "Could not change the status") });
        return;
      }
      const label = statuses.find((item) => item.slug === status)?.label || status;
      setOrders((current) => (current ? current.map((item) => (item.id === order.id ? { ...item, statusSlug: status, statusLabel: label } : item)) : current));
      const told = result.notified === "sent" || result.notified === "duplicate";
      setNote({
        id: order.id,
        ok: true,
        text: told
          ? t("تم تغيير الحالة في سلة، وأُرسلت للعميل رسالة واتساب بالحالة الجديدة.", "Status changed in Salla, and the customer got a WhatsApp message with the new status.")
          : t("تم تغيير الحالة في سلة، لكن لم تُرسل رسالة للعميل. تأكد من رقم العميل ومن قالب رسائل سلة في إعدادات المتجر.", "Status changed in Salla, but no message reached the customer. Check the customer's number and the Salla messages template in the store settings.")
      });
    } catch {
      setNote({ id: order.id, ok: false, text: t("تعذر الاتصال بالخادم", "Could not reach the server") });
    } finally {
      setBusyId("");
    }
  }

  return (
    <section className="store-orders-panel">
      <div className="store-orders-head">
        <h4>{t("طلبات سلة", "Salla orders")}</h4>
        <div className="store-order-actions">
          <button type="button" className="primary-action" onClick={() => setCreating((value) => !value)}>{t("طلب جديد", "New order")}</button>
          <button type="button" className="soft-action" disabled={loading} onClick={() => void load()}>{loading ? t("جارٍ التحميل...", "Loading...") : t("تحديث", "Refresh")}</button>
        </div>
      </div>
      {creating ? <SallaNewOrderForm onClose={() => setCreating(false)} onCreated={() => void load()} /> : null}
      <span className="store-orders-hint">{t("غيّر حالة الطلب من هنا وتُحدَّث في سلة مباشرة. رسالة العميل حسب نص الحالة في متجرك، وتصل عبر واتساب إذا كان Linkly هو تطبيق تنبيهات واتساب في سلة (التفاصيل في «رسائل سلة»).", "Change an order's status here and it updates in Salla right away. The customer's message follows the status text in your store, and arrives on WhatsApp when Linkly is the WhatsApp alerts app in Salla (see “Salla messages”).")}</span>
      {error ? <p className="store-orders-error">{error}</p> : null}
      {orders && !orders.length && !error ? <p>{t("لا توجد طلبات.", "No orders.")}</p> : null}
      <div className="store-orders-list">
        {(orders || []).map((order) => (
          <div className="store-order-row" key={order.id}>
            <div className="store-order-main">
              <b dir="ltr">#{order.reference}</b>
              <span>{order.customerName || t("عميل", "Customer")}{order.customerPhone ? ` · ${order.customerPhone}` : ""}</span>
              <small>{order.total ? `${formatNumber(order.total)} ${order.currency}` : ""}</small>
              {order.shippingCompany || order.trackingNumber ? <small className="store-order-ship">🚚 {order.shippingCompany}{order.trackingNumber ? ` · ${order.trackingNumber}` : ""}</small> : null}
            </div>
            <span className="store-order-status">{order.statusLabel || order.statusSlug}</span>
            <div className="store-order-actions">
              <CustomSelect className="store-status-select" ariaLabel={t("الحالة الجديدة", "New status")} value={choice[order.id] ?? order.statusSlug} onChange={(value) => setChoice((current) => ({ ...current, [order.id]: value }))} options={[...(!statuses.some((item) => item.slug === order.statusSlug) ? [{ value: order.statusSlug, label: order.statusLabel || order.statusSlug }] : []), ...statuses.map((item) => ({ value: item.slug, label: item.label }))]} />
              <button type="button" className="primary-action" disabled={busyId === order.id || !choice[order.id] || choice[order.id] === order.statusSlug} onClick={() => void apply(order)}>
                {busyId === order.id ? t("جارٍ التحديث...", "Updating...") : t("تحديث الحالة", "Update status")}
              </button>
              <button type="button" className="soft-action" onClick={() => setPanel(panel?.id === order.id && panel.kind === "ship" ? null : { id: order.id, kind: "ship" })}>{t("إنشاء شحنة", "Create shipment")}</button>
              <button type="button" className="soft-action" onClick={() => setPanel(panel?.id === order.id && panel.kind === "edit" ? null : { id: order.id, kind: "edit" })}>{t("تعديل العنوان والمستلم", "Edit address & recipient")}</button>
            </div>
            {panel?.id === order.id && panel.kind === "ship" ? <SallaShipmentForm orderId={order.id} reference={order.reference} onClose={() => setPanel(null)} /> : null}
            {panel?.id === order.id && panel.kind === "edit" ? <SallaOrderEditForm orderId={order.id} reference={order.reference} onClose={() => setPanel(null)} /> : null}
            {note?.id === order.id ? <span className={note.ok ? "store-order-ok" : "store-orders-error"}>{note.text}</span> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
