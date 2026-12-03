import { randomUUID } from "crypto";
import { ensureSchema } from "./database";
import { history, monthOf, revenueRows, shiftMonth, summarize, type Expense, type MonthInput, type MonthSummary, type RevenueRow } from "./finance-report";
import { prisma } from "./prisma";
import { getSubscriptionPayments } from "./subscriptions";
import { parseStoredDate } from "./time";

export type FinanceMonth = {
  month: string; currentMonth: string; months: string[]; rows: RevenueRow[]; expenses: Expense[]; monthNote: string;
  summary: MonthSummary; previous: MonthSummary; previousExpenses: Expense[]; history: ReturnType<typeof history>;
  /** The latest earlier month with expenses, to start a new month's lines from. */
  template: { month: string; expenses: Expense[] } | null;
};

async function expensesOf(month: string): Promise<Expense[]> {
  const lines = await prisma.financeExpense.findMany({ where: { month }, orderBy: { position: "asc" } });
  return lines.map((line) => ({ id: line.id, vendor: line.vendor, usage: line.usage, amount: line.amountHalalas / 100 }));
}

/** Everything the finance page and the printed report show for one month. */
export async function loadFinanceMonth(month: string, now = new Date()): Promise<FinanceMonth> {
  await ensureSchema();
  const before = shiftMonth(month, -1);
  const [payments, expenses, previousExpenses, monthNote, allExpenses, allNotes] = await Promise.all([
    getSubscriptionPayments(), expensesOf(month), expensesOf(before),
    prisma.financeMonthNote.findUnique({ where: { month } }),
    prisma.financeExpense.findMany({ orderBy: { month: "asc" }, select: { month: true, amountHalalas: true, vendor: true } }),
    prisma.financeMonthNote.findMany({ select: { month: true } })
  ]);
  const inMonth = revenueRows(payments, month);
  const stored = inMonth.length ? await prisma.financePaymentNote.findMany({ where: { paymentId: { in: inMonth.map((row) => row.id) } } }) : [];
  const notes = new Map(stored.map((note) => [note.paymentId, note.note]));
  const rows = inMonth.map((row) => ({ ...row, note: notes.get(row.id) ?? "" }));

  // The picker runs from the first month with anything in it, and always offers at least the last twelve.
  const currentMonth = monthOf(now);
  const dated = payments.map((payment) => parseStoredDate(payment.completedAt) ?? parseStoredDate(payment.createdAt)).filter((date): date is Date => Boolean(date)).map(monthOf);
  const first = [shiftMonth(currentMonth, -11), month, allExpenses[0]?.month ?? currentMonth, ...dated].sort()[0];
  const months: string[] = [];
  for (let at = currentMonth; at >= first && months.length < 120; at = shiftMonth(at, -1)) months.push(at);

  const templateMonth = allExpenses.map((line) => line.month).filter((at) => at < month).pop();
  const template = templateMonth ? { month: templateMonth, expenses: await expensesOf(templateMonth) } : null;

  return {
    template, month, currentMonth, months, rows, expenses, monthNote: monthNote?.note ?? "",
    summary: summarize(rows, expenses), previous: summarize(revenueRows(payments, before), previousExpenses), previousExpenses,
    history: history(payments, allExpenses.map((line) => ({ month: line.month, amount: line.amountHalalas / 100, vendor: line.vendor })), currentMonth, allNotes.map((note) => note.month))
  };
}

/** Replaces the month's expense lines and note, and saves the notes written beside its payments. */
export async function saveFinanceMonth(input: MonthInput, by: string) {
  await ensureSchema();
  const now = new Date().toISOString();
  const ids = Object.keys(input.paymentNotes);
  const written = ids.filter((id) => input.paymentNotes[id]);
  await prisma.$transaction([
    prisma.financeExpense.deleteMany({ where: { month: input.month } }),
    ...input.expenses.map((line, position) => prisma.financeExpense.create({
      data: { id: `fexp-${randomUUID()}`, month: input.month, vendor: line.vendor, usage: line.usage, amountHalalas: Math.round(line.amount * 100), position, updatedAt: now, updatedBy: by }
    })),
    prisma.financeMonthNote.deleteMany({ where: { month: input.month } }),
    ...(input.monthNote ? [prisma.financeMonthNote.create({ data: { month: input.month, note: input.monthNote, updatedAt: now, updatedBy: by } })] : []),
    prisma.financePaymentNote.deleteMany({ where: { paymentId: { in: ids } } }),
    ...written.map((paymentId) => prisma.financePaymentNote.create({ data: { paymentId, note: input.paymentNotes[paymentId], updatedAt: now, updatedBy: by } }))
  ]);
}
