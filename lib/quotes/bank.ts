// The bank account a client transfers to. It is kept in the database and filled in from the panel, never written in the code
// (the code repository is public).

export type BankDetails = { bankName: string; accountName: string; iban: string; accountNumber: string };
export const EMPTY_BANK: BankDetails = { bankName: "", accountName: "", iban: "", accountNumber: "" };

export const cleanIban = (value: string) => value.replace(/\s+/g, "").toUpperCase();

/** A Saudi IBAN: SA and 22 more characters whose check digits add up (ISO 13616, mod 97), so a mistyped digit is caught. */
export function isSaudiIban(value: string): boolean {
  const iban = cleanIban(value);
  if (!/^SA\d{2}[0-9A-Z]{20}$/.test(iban)) return false;
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    for (const digit of String(parseInt(char, 36))) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

/** In groups of four, the way it is read out and typed. */
export const spacedIban = (value: string) => cleanIban(value).replace(/(.{4})(?=.)/g, "$1 ");

/** Only a complete account is shown to a client: the name it is in and a valid IBAN. */
export const hasBank = (bank: BankDetails | null | undefined): bank is BankDetails => Boolean(bank && bank.accountName && isSaudiIban(bank.iban));
