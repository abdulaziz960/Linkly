import { prisma } from "../prisma";
import { cleanIban, EMPTY_BANK, isSaudiIban, type BankDetails } from "./bank";
import { ensureQuotesSchema } from "./store";

export async function getBankDetails(): Promise<BankDetails> {
  await ensureQuotesSchema();
  const row = (await prisma.$queryRaw<Array<{ value: string }>>`SELECT value FROM quote_settings WHERE key = 'bank'`)[0];
  if (!row) return EMPTY_BANK;
  try { return { ...EMPTY_BANK, ...(JSON.parse(row.value) as Partial<BankDetails>) }; } catch { return EMPTY_BANK; }
}

export type SaveBankResult = { ok: true; bank: BankDetails } | { ok: false; error: string };

/** Saves the account, or clears it when everything is empty. */
export async function saveBankDetails(input: Partial<Record<keyof BankDetails, unknown>>): Promise<SaveBankResult> {
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const bank: BankDetails = { bankName: text(input.bankName, 80), accountName: text(input.accountName, 120), iban: cleanIban(text(input.iban, 40)), accountNumber: text(input.accountNumber, 40).replace(/\s+/g, "") };
  if (bank.bankName || bank.accountName || bank.iban || bank.accountNumber) {
    if (!bank.bankName || !bank.accountName) return { ok: false, error: "اكتب اسم البنك واسم صاحب الحساب" };
    if (!isSaudiIban(bank.iban)) return { ok: false, error: "رقم الآيبان غير صحيح، راجعه رقمًا رقمًا" };
    if (bank.accountNumber && !/^\d{6,30}$/.test(bank.accountNumber)) return { ok: false, error: "رقم الحساب أرقام فقط" };
  }
  await ensureQuotesSchema();
  await prisma.$executeRaw`INSERT INTO quote_settings (key, value, updated_at) VALUES ('bank', ${JSON.stringify(bank)}, ${new Date().toISOString()})
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;
  return { ok: true, bank };
}
