import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "../../../../../lib/auth";
import { isMoyasarConfigured, paymentStatementDescriptor } from "../../../../../lib/moyasar";
import { getMoyasarPublishableKey } from "../../../../../lib/moyasar-publishable";
import { PAYMENT_STATUS } from "../../../../../lib/payment-status";
import { storageOrderOf } from "../../../../../lib/storage";
import { findStoragePayment } from "../../../../../lib/storage-addon";
import { expectedHalalas } from "../../../../../lib/subscriptions";
import { getTaxProfile } from "../../../../../lib/tax-profile";
import { billingTenantFor } from "../../../../../lib/workspaces/store";
import TaxProfileCard from "../../../TaxProfileCard";
import PayTaxSummary from "../../PayTaxSummary";
import StorageCardPay from "./StorageCardPay";
import "../../../billing.css";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "شراء مساحة | Linkly" } };

export default async function StoragePayPage({ params, searchParams }: { params: Promise<{ paymentId: string }>; searchParams: Promise<{ id?: string }> }) {
  const user = await getCurrentUser({ allowExpired: true });
  const { paymentId } = await params;
  if (!user) redirect(`/login?next=${encodeURIComponent(`/billing/pay/storage/${paymentId}`)}`);
  if (user.role !== "مالك الحساب") redirect("/dashboard");
  const account = await billingTenantFor(user.tenantId);
  const payment = await findStoragePayment(account, paymentId);
  if (!payment) redirect("/billing/storage");
  if (payment.status === PAYMENT_STATUS.completed) redirect("/billing/storage?bought=1");
  if (payment.status !== PAYMENT_STATUS.pending) redirect("/billing/storage");

  const order = storageOrderOf(payment.metadataJson);
  const publishableKey = getMoyasarPublishableKey();
  const description = `مساحة تخزين إضافية ${order.gb} جيجا - Linkly`;
  return (
    <main className="test-checkout">
      <section>
        <Image src="/assets/linkly-logo.png" alt="" width={88} height={49} />
        <h1>إتمام الدفع</h1>
        <p>مساحة تخزين إضافية {order.gb} جيجا. هذه الدفعة عن المدة الباقية من اشتراككم، وبعدها يُضاف {order.monthlyHalalas / 100} ر.س شهريًا (قبل الضريبة) إلى كل تجديد حتى تلغوها.</p>
        <PayTaxSummary payment={payment} />
        <TaxProfileCard initial={await getTaxProfile(account)} />
        {publishableKey && isMoyasarConfigured() ? (
          <StorageCardPay paymentId={payment.id} amountHalalas={expectedHalalas(payment)} description={description} publishableKey={publishableKey} statementDescriptor={paymentStatementDescriptor()} returnedPaymentId={(await searchParams).id ?? ""} />
        ) : (
          <p className="billing-error" role="alert">بوابة الدفع غير مهيأة حاليًا. تواصل مع الدعم الفني.</p>
        )}
        <p><Link href="/billing/storage">العودة إلى التخزين</Link></p>
      </section>
    </main>
  );
}
