import { priceForCycle } from "../../../lib/billing-pricing";
import type { SubscriptionRow } from "../types";
import { EXTRA_USER_PRICE, getRenewalAlert } from "../utils";

export type ClientStatusFilter = "الكل" | "نشط" | "بانتظار الدفع" | "تجربة" | "متوقف";
export type ClientSort = "recent" | "name" | "renewal" | "revenue";

export const STATUS_FILTERS: ClientStatusFilter[] = ["الكل", "نشط", "بانتظار الدفع", "تجربة", "متوقف"];

export const SORT_OPTIONS: Array<{ value: ClientSort; label: string }> = [
  { value: "recent", label: "الأحدث" },
  { value: "name", label: "اسم العميل" },
  { value: "renewal", label: "أقرب تجديد" },
  { value: "revenue", label: "أعلى إيراد" }
];

export type ClientFilters = { query: string; status: ClientStatusFilter; followUpOnly: boolean };

/** Users above the plan limit are billed per head on top of the subscription. */
export function invoiceBreakdown(client: Pick<SubscriptionRow, "amount" | "employeeCount" | "employeeLimit">) {
  const extraUsers = Math.max(0, client.employeeCount - client.employeeLimit);
  const extraAmount = extraUsers * EXTRA_USER_PRICE;
  return { extraUsers, extraAmount, total: client.amount + extraAmount };
}

/**
 * What an annual subscriber pays per year.
 *
 * `amount` is the price of one billing period: a checkout payment stores the whole annual charge
 * (e.g. 5,391 for a 599/month plan), while a subscription whose cycle was only switched by hand can
 * still hold the monthly price (e.g. 199). The plan's monthly price tells them apart: an amount well
 * above one month of the plan is already the annual total and is not multiplied again.
 */
export function annualInvoice(client: Pick<SubscriptionRow, "amount" | "employeeCount" | "employeeLimit">, planMonthlyPrice?: number) {
  const { extraAmount } = invoiceBreakdown(client);
  const amountIsAnnual = Boolean(planMonthlyPrice) && client.amount > (planMonthlyPrice ?? 0) * 1.5;
  const subscription = amountIsAnnual ? client.amount : priceForCycle(client.amount, "سنوي");
  const total = subscription + priceForCycle(extraAmount, "سنوي");
  return { total, monthlyEquivalent: Math.round(total / 12) };
}

export function needsFollowUp(client: SubscriptionRow) {
  return getRenewalAlert(client) !== null;
}

export function filterClients(clients: SubscriptionRow[], filters: ClientFilters) {
  const query = filters.query.trim().toLowerCase();
  return clients.filter((client) => {
    if (filters.status !== "الكل" && client.status !== filters.status) return false;
    if (filters.followUpOnly && !needsFollowUp(client)) return false;
    if (!query) return true;
    return (
      client.companyName.toLowerCase().includes(query) ||
      client.ownerName.toLowerCase().includes(query) ||
      client.ownerEmail.toLowerCase().includes(query)
    );
  });
}

export function sortClients(clients: SubscriptionRow[], sort: ClientSort) {
  const sorted = [...clients];
  if (sort === "name") sorted.sort((a, b) => a.companyName.localeCompare(b.companyName, "ar"));
  else if (sort === "renewal") sorted.sort((a, b) => (a.renewalAt || "9999").localeCompare(b.renewalAt || "9999"));
  else if (sort === "revenue") sorted.sort((a, b) => invoiceBreakdown(b).total - invoiceBreakdown(a).total);
  return sorted;
}

export function clientCounts(clients: SubscriptionRow[]) {
  return {
    total: clients.length,
    active: clients.filter((client) => client.status === "نشط").length,
    awaiting: clients.filter((client) => client.status === "بانتظار الدفع").length,
    trial: clients.filter((client) => client.status === "تجربة").length,
    paused: clients.filter((client) => client.status === "متوقف").length,
    followUp: clients.filter(needsFollowUp).length
  };
}

/** Renewal/trial-end values are a plain date for paid plans but a full ISO timestamp for trials. */
export function formatRenewalDate(value: string, withTime = false): string {
  if (!value) return "غير محدد";
  if (!value.includes("T")) return value;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return value;
  return new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", withTime ? { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" } : { dateStyle: "medium", timeZone: "Asia/Riyadh" }).format(time);
}
