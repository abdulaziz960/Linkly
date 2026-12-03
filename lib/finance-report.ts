import { MANUAL_PAYMENT_METHODS } from "./manual-payment-methods";
import { PAYMENT_STATUS } from "./payment-status";
import { parseStoredDate } from "./time";

/**
 * The platform's own monthly books: what clients paid (read from the payment ledger) against what the platform spent
 * (typed in by the team). Pure functions, shared by the admin page, the API and the printable report.
 */

export const MONTH_NAMES = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"] as const;
export const EXPENSE_SUGGESTIONS = ["Google Cloud", "Google Gemini", "Meta / واتساب", "Resend", "Sentry", "GitHub", "Claude", "ميسر (رسوم)", "الدومين", "Taqnyat"] as const;
export const MAX_EXPENSES = 100;
export const MAX_NOTE = 300;
export const MAX_MONTH_NOTE = 2000;

export type PaymentKind = "electronic" | "bank" | "other";
export type LedgerPayment = {
  id: string; tenantId: string; companyName: string; source: string; status: string; gateway?: string | null; paymentMethod?: string | null;
  moyasarId?: string | null; metadataJson?: string | null; createdAt?: string | null; completedAt?: string | null; totalAmount: number; vatAmount: number;
};
export type RevenueRow = { id: string; date: string; tenantId: string; companyName: string; source: string; kind: PaymentKind; method: string; total: number; vat: number; note: string };
export type Expense = { id: string; vendor: string; usage: string; amount: number };
export type MonthSummary = {
  collected: number; vat: number; expenses: number; profit: number; operations: number; clients: number;
  byKind: Record<PaymentKind, number>; bySource: Array<{ source: string; total: number; operations: number }>;
};

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const sum = (values: number[]) => round2(values.reduce((total, value) => total + value, 0));

export const isMonth = (value: unknown): value is string => typeof value === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(value);

/** The calendar month in Riyadh (UTC+3, no daylight saving). */
export function monthOf(date: Date): string {
  return new Date(date.getTime() + 3 * 3600_000).toISOString().slice(0, 7);
}

export function shiftMonth(month: string, by: number): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7);
}

export const monthName = (month: string) => MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
export const monthLabel = (month: string) => `${monthName(month)} ${month.slice(0, 4)}`;
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
/** What the saved PDF is called. */
export const reportFileName = (month: string) => `لنكلي - ${monthName(month)}`;

export function formatSar(value: number) {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** How a completed payment reached the platform. Null for test payments, which are never revenue. */
export function paymentChannel(payment: Pick<LedgerPayment, "gateway" | "paymentMethod" | "moyasarId">): { kind: PaymentKind; method: string } | null {
  const gateway = payment.gateway ?? "";
  const reference = payment.moyasarId ?? "";
  if (gateway === "test" || gateway === "stripe" || /^(test_|stripe_test_)/.test(reference)) return null;
  if (gateway === "shopify") return { kind: "electronic", method: "Shopify" };
  if (gateway === "salla") return { kind: "electronic", method: "سلة" };
  if (gateway === "moyasar" || (!gateway && reference)) return { kind: "electronic", method: "دفع إلكتروني" };
  const method = payment.paymentMethod ?? "";
  if ((MANUAL_PAYMENT_METHODS as readonly string[]).includes(method)) return { kind: method === "تحويل بنكي" ? "bank" : "other", method };
  return { kind: "other", method: "إضافة يدوية" };
}

/** The completed, real payments of one month, oldest first. */
export function revenueRows(payments: LedgerPayment[], month: string, notes: Record<string, string> = {}): RevenueRow[] {
  const rows: Array<RevenueRow & { at: number }> = [];
  for (const payment of payments) {
    if (payment.status !== PAYMENT_STATUS.completed || !(payment.totalAmount > 0)) continue;
    const date = parseStoredDate(payment.completedAt) ?? parseStoredDate(payment.createdAt);
    if (!date || monthOf(date) !== month) continue;
    const channel = paymentChannel(payment);
    if (!channel) continue;
    rows.push({
      at: date.getTime(), id: payment.id, date: new Date(date.getTime() + 3 * 3600_000).toISOString().slice(0, 10),
      tenantId: payment.tenantId, companyName: payment.companyName, source: payment.source, ...channel,
      total: round2(payment.totalAmount), vat: round2(payment.vatAmount), note: notes[payment.id] ?? ""
    });
  }
  rows.sort((a, b) => a.at - b.at);
  return rows.map((entry) => { const row: RevenueRow & { at?: number } = { ...entry }; delete row.at; return row; });
}

export function summarize(rows: RevenueRow[], expenses: Array<Pick<Expense, "amount">>): MonthSummary {
  const collected = sum(rows.map((row) => row.total));
  const vat = sum(rows.map((row) => row.vat));
  const spent = sum(expenses.map((expense) => expense.amount));
  const ofKind = (kind: PaymentKind) => sum(rows.filter((row) => row.kind === kind).map((row) => row.total));
  const sources = [...new Set(rows.map((row) => row.source))];
  return {
    collected, vat, expenses: spent, profit: round2(collected - vat - spent), operations: rows.length,
    clients: new Set(rows.map((row) => row.tenantId)).size,
    byKind: { electronic: ofKind("electronic"), bank: ofKind("bank"), other: ofKind("other") },
    bySource: sources.map((source) => {
      const own = rows.filter((row) => row.source === source);
      return { source, total: sum(own.map((row) => row.total)), operations: own.length };
    }).sort((a, b) => b.total - a.total)
  };
}

export type Totals = { expenses: number; collected: number; vat: number; profit: number; byKind: Record<PaymentKind, number>; byVendor: Array<{ vendor: string; total: number }> };
export type MonthTotals = Totals & { month: string };

/** The sum of several months (a year, or everything). */
export function addUp(rows: Totals[]): Totals {
  const total = (pick: (row: Totals) => number) => sum(rows.map(pick));
  const vendors = new Map<string, number>();
  for (const line of rows.flatMap((row) => row.byVendor)) vendors.set(line.vendor, round2((vendors.get(line.vendor) ?? 0) + line.total));
  return {
    expenses: total((row) => row.expenses), collected: total((row) => row.collected), vat: total((row) => row.vat), profit: total((row) => row.profit),
    byKind: { electronic: total((row) => row.byKind.electronic), bank: total((row) => row.byKind.bank), other: total((row) => row.byKind.other) },
    byVendor: [...vendors].map(([vendor, amount]) => ({ vendor, total: amount })).sort((a, b) => b.total - a.total)
  };
}

/** Every month that has a payment or an expense, newest first, with the sum of them all. */
export function history(payments: LedgerPayment[], expenses: Array<{ month: string; amount: number; vendor?: string }>, upTo: string, noted: string[] = []): { months: MonthTotals[]; total: Totals } {
  const paid = payments.map((payment) => parseStoredDate(payment.completedAt) ?? parseStoredDate(payment.createdAt)).filter((date): date is Date => Boolean(date)).map(monthOf);
  const entered = new Set([...expenses.map((line) => line.month), ...noted]);
  const months = [...new Set([...paid, ...entered])].filter((month) => month <= upTo).sort().reverse()
    .map((month) => {
      const own = expenses.filter((line) => line.month === month);
      const summary = summarize(revenueRows(payments, month), own);
      const byVendor = addUp(own.filter((line) => line.vendor).map((line) => ({ expenses: 0, collected: 0, vat: 0, profit: 0, byKind: { electronic: 0, bank: 0, other: 0 }, byVendor: [{ vendor: line.vendor!, total: line.amount }] }))).byVendor;
      return { month, expenses: summary.expenses, collected: summary.collected, vat: summary.vat, profit: summary.profit, byKind: summary.byKind, byVendor };
    })
    // A month is listed when money came in, or the team wrote something for it.
    .filter((row) => row.collected > 0 || entered.has(row.month));
  return { months, total: addUp(months) };
}

/** Percentage change, or null when there is nothing to compare with. */
export const changePercent = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);

/** Accepts Arabic digits and separators, since the amounts are typed on Arabic keyboards. Null when it is not an amount. */
export function parseAmount(value: unknown): number | null {
  const text = String(value ?? "")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".").replace(/[,٬\s]/g, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const amount = round2(Number(text));
  return amount <= 10_000_000 ? amount : null;
}

export type MonthInput = { month: string; expenses: Array<Omit<Expense, "id">>; monthNote: string; paymentNotes: Record<string, string> };

export function readMonthInput(body: unknown): { ok: true; value: MonthInput } | { ok: false; error: string } {
  const input = (body ?? {}) as { month?: unknown; expenses?: unknown; monthNote?: unknown; paymentNotes?: unknown };
  if (!isMonth(input.month)) return { ok: false, error: "الشهر غير صحيح" };
  if (!Array.isArray(input.expenses) || input.expenses.length > MAX_EXPENSES) return { ok: false, error: `قائمة المصروفات غير صحيحة (الحد ${MAX_EXPENSES} بند)` };
  const expenses: MonthInput["expenses"] = [];
  for (const raw of input.expenses) {
    const line = (raw ?? {}) as { vendor?: unknown; usage?: unknown; amount?: unknown };
    const vendor = String(line.vendor ?? "").trim().slice(0, 80);
    const usage = String(line.usage ?? "").trim().slice(0, 160);
    const typed = String(line.amount ?? "").trim();
    if (!vendor && !usage && !typed) continue;
    if (!vendor) return { ok: false, error: "اكتب اسم المنصة لكل بند مصروف" };
    const amount = parseAmount(typed);
    if (amount === null) return { ok: false, error: `اكتب مبلغًا صحيحًا لـ «${vendor}»` };
    expenses.push({ vendor, usage, amount });
  }
  const paymentNotes: Record<string, string> = {};
  if (input.paymentNotes && typeof input.paymentNotes === "object") {
    for (const [id, note] of Object.entries(input.paymentNotes as Record<string, unknown>).slice(0, 2000)) paymentNotes[id] = String(note ?? "").trim().slice(0, MAX_NOTE);
  }
  return { ok: true, value: { month: input.month, expenses, monthNote: String(input.monthNote ?? "").trim().slice(0, MAX_MONTH_NOTE), paymentNotes } };
}
