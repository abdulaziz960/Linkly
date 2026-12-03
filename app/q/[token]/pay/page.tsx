import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getMoyasarPublishableKey } from "../../../../lib/moyasar-publishable";
import { isMoyasarConfigured, paymentStatementDescriptor } from "../../../../lib/moyasar";
import { PAYMENT_STATUS } from "../../../../lib/payment-status";
import { prisma } from "../../../../lib/prisma";
import { expectedHalalas } from "../../../../lib/subscriptions";
import { EMPTY_BANK, hasBank } from "../../../../lib/quotes/bank";
import { getBankDetails } from "../../../../lib/quotes/bank-store";
import { formatSar } from "../../../../lib/quotes/model";
import { getQuoteByToken } from "../../../../lib/quotes/store";
import BankTransferBlock from "../../../quotes/BankTransferBlock";
import QuoteCardPay from "./QuoteCardPay";
import "../../../quotes/quote-document.css";
import "../quote-page.css";
import "../../../billing/billing.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "سداد عرض السعر | لنكلي", robots: { index: false, follow: false } };

/** Where the client of an approved quote pays it: by card for exactly the quote's total, or by transfer. No account is needed to pay. */
export default async function QuotePayPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ id?: string }> }) {
  const { token } = await params;
  const quote = await getQuoteByToken(token);
  if (!quote) notFound();
  if (quote.status !== "approved") redirect(`/q/${encodeURIComponent(token)}`);

  const where = { id: quote.paymentId };
  const payment = !quote.paymentId ? null : quote.linkedExisting ? await prisma.campaignPayment.findUnique({ where }) : await prisma.subscriptionPayment.findUnique({ where });
  const paid = Boolean(quote.paidAt) || payment?.status === PAYMENT_STATUS.completed;
  const bank = quote.hideBank ? EMPTY_BANK : await getBankDetails();
  const publishableKey = getMoyasarPublishableKey();
  const card = Boolean(publishableKey) && isMoyasarConfigured() && payment?.status === PAYMENT_STATUS.pending;

  return (
    <main className="quote-page">
      <section className="quote-pay">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/assets/linkly-logo.png" alt="Linkly" width={88} height={49} />
        <h1>سداد عرض السعر {quote.number}</h1>
        <p className="quote-pay-for">{quote.customerName}</p>
        <dl className="quote-pay-sum">
          <div><dt>الإجمالي قبل الضريبة</dt><dd>{formatSar(quote.subtotalHalalas)} ريال</dd></div>
          <div><dt>ضريبة القيمة المضافة</dt><dd>{formatSar(quote.vatHalalas)} ريال</dd></div>
          <div className="quote-pay-total"><dt>المبلغ المستحق</dt><dd>{formatSar(quote.totalHalalas)} ريال</dd></div>
        </dl>

        {paid ? (
          <div className="quote-page-note quote-page-note-ok" role="status">
            تم استلام الدفعة، شكرًا لكم.{quote.linkedExisting ? " أُضيف ما في العرض إلى حسابكم." : " اشتراككم مفعّل، وادخلوا من رابط التفعيل المرسل إلى بريدكم إن لم تفعّلوا حسابكم بعد."}
          </div>
        ) : !payment ? (
          <div className="quote-page-note quote-page-note-warn" role="status">نجهّز دفعتكم وسنرسل لكم رابط السداد قريبًا.</div>
        ) : (
          <>
            {card ? (
              <div className="quote-pay-box">
                <h2>الدفع بالبطاقة</h2>
                <p>{quote.linkedExisting ? "تُضاف الرسائل إلى رصيدكم بعد نجاح الدفع مباشرة." : "يتفعّل اشتراككم بعد نجاح الدفع مباشرة."}</p>
                <QuoteCardPay token={token} paymentId={payment.id} amountHalalas={expectedHalalas(payment)} description={`عرض سعر ${quote.number} - Linkly`} publishableKey={publishableKey} statementDescriptor={paymentStatementDescriptor()} returnedPaymentId={(await searchParams).id ?? ""} />
              </div>
            ) : null}
            {hasBank(bank) ? <BankTransferBlock bank={bank} number={quote.number} note="يتم التفعيل بعد تأكيد استلام الحوالة." /> : null}
            {!card && !hasBank(bank) ? <div className="quote-page-note quote-page-note-warn" role="status">تواصلوا معنا لإتمام السداد.</div> : null}
          </>
        )}
        {quote.source === "uploaded" ? null : <p className="quote-pay-back"><Link href={`/q/${encodeURIComponent(token)}`}>عرض تفاصيل عرض السعر</Link></p>}
      </section>
    </main>
  );
}
