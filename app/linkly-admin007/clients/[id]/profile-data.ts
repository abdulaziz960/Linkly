import type { PaymentRow, SubscriptionRow } from "../../types";
import type { Tone } from "../../ds/primitives";

/** Totals shown on a client's profile. Only completed payments count as collected. */
export function billingSummary(payments: Array<Pick<PaymentRow, "amount" | "totalAmount" | "status" | "createdAt">>) {
  const collected = payments.filter((payment) => payment.status === "مكتمل").reduce((sum, payment) => sum + (payment.totalAmount ?? payment.amount), 0);
  const outstanding = payments.filter((payment) => payment.status === "قيد الانتظار").reduce((sum, payment) => sum + (payment.totalAmount ?? payment.amount), 0);
  return { collected, outstanding, paymentCount: payments.length, completedCount: payments.filter((payment) => payment.status === "مكتمل").length };
}

export function newestFirst<T extends { createdAt?: string }>(rows: T[]) {
  return [...rows].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export const PAYMENT_TONE: Record<string, Tone> = {
  مكتمل: "success",
  "قيد الانتظار": "warning",
  فشل: "danger",
  "منتهي الصلاحية": "neutral",
  مسترد: "info"
};

export const LOG_TONE: Record<string, Tone> = { معلومة: "info", تنبيه: "warning", خطأ: "danger" };
