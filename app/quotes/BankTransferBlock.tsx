import { spacedIban, type BankDetails } from "../../lib/quotes/bank";

/** The account to transfer a quotation to, the same on the quote itself and on its payment page. */
export default function BankTransferBlock({ bank, number, note = "" }: { bank: BankDetails; number: string; note?: string }) {
  return (
    <div className="qd-bank">
      <h3>التحويل البنكي</h3>
      <dl>
        <div><dt>البنك</dt><dd>{bank.bankName}</dd></div>
        <div><dt>اسم الحساب</dt><dd>{bank.accountName}</dd></div>
        <div><dt>الآيبان</dt><dd dir="ltr">{spacedIban(bank.iban)}</dd></div>
        {bank.accountNumber ? <div><dt>رقم الحساب</dt><dd dir="ltr">{bank.accountNumber}</dd></div> : null}
      </dl>
      <p>اكتبوا رقم العرض {number} في ملاحظات التحويل. {note}</p>
    </div>
  );
}
