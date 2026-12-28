"use client";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import "../billing.css";
import { useStoredLanguage } from "../../useStoredLanguage";

const copy = {
  ar: {
    subscription: {
      heading: "تم تفعيل الاشتراك",
      body: "اكتملت رحلة الشراء بنجاح وأصبحت الباقة نشطة على حسابك.",
      failedHeading: "تعذر إتمام الدفع",
      failedBody: "لم يتم تأكيد الدفعة بعد بنك البطاقة. لم يُخصم أي مبلغ وما تفعّل الاشتراك."
    },
    campaign_topup: {
      heading: "تمت إضافة الرصيد",
      body: "اكتملت عملية الشحن بنجاح وأصبح الرصيد الجديد متاحًا لحملاتك.",
      failedHeading: "تعذر إتمام الدفع",
      failedBody: "لم يتم تأكيد الدفعة بعد بنك البطاقة. لم يُخصم أي مبلغ ولم يُضَف أي رصيد."
    },
    email_topup: {
      heading: "تمت إضافة رصيد البريد",
      body: "اكتملت عملية الشحن بنجاح وأصبح الرصيد الجديد متاحًا لحملاتك البريدية.",
      failedHeading: "تعذر إتمام الدفع",
      failedBody: "لم يتم تأكيد الدفعة بعد بنك البطاقة. لم يُخصم أي مبلغ ولم يُضَف أي رصيد."
    },
    pendingHeading: "نتحقق من الدفعة",
    pendingBody: "إذا خُصم المبلغ من بطاقتك فستُضاف الدفعة إلى حسابك تلقائيًا خلال دقائق. لا تدفع مرة ثانية.",
    backToDashboard: "العودة إلى المحادثات",
    confirming: "جارٍ التحقق من الدفعة..."
  },
  en: {
    subscription: {
      heading: "Subscription activated",
      body: "Your purchase completed successfully and the plan is now active on your account.",
      failedHeading: "Payment not completed",
      failedBody: "Your bank did not confirm the payment. Nothing was charged and the plan was not activated."
    },
    campaign_topup: {
      heading: "Balance topped up",
      body: "Your top-up completed successfully and the new balance is now available for your campaigns.",
      failedHeading: "Payment not completed",
      failedBody: "Your bank did not confirm the payment. Nothing was charged and no balance was added."
    },
    email_topup: {
      heading: "Email credit added",
      body: "Your top-up completed successfully and the new credit is now available for your email campaigns.",
      failedHeading: "Payment not completed",
      failedBody: "Your bank did not confirm the payment. Nothing was charged and no balance was added."
    },
    pendingHeading: "Checking your payment",
    pendingBody: "If your card was charged, the payment will be added to your account automatically within minutes. Please don't pay again.",
    backToDashboard: "Back to conversations",
    confirming: "Confirming your payment..."
  }
} as const;

type Lang = keyof typeof copy;
type Kind = "subscription" | "campaign_topup" | "email_topup";

const confirmUrlByKind: Record<Kind, string> = {
  subscription: "/api/billing/confirm-payment",
  campaign_topup: "/api/campaigns/balance/confirm-payment",
  email_topup: "/api/email-promotions/balance/confirm-payment"
};

/**
 * Cards needing out-of-band 3-D Secure fully navigate away and back here
 * instead of resolving inside MoyasarPayForm's on_completed, so this page
 * can be reached before the confirm-payment route ever ran. Never trust
 * that arrival alone as proof of payment (mirrors the "never trust the
 * caller" rule in lib/moyasar-webhook.ts) - if a moyasarPaymentId comes back
 * in the query string, re-run the same server-verified confirm before
 * showing anything as activated. `kind` (threaded through by MoyasarPayForm)
 * picks which payment row and copy this checkout was for.
 */
function BillingSuccessStatus({ lang }: { lang: Lang }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paymentId = searchParams.get("paymentId");
  const moyasarPaymentId = searchParams.get("id");
  const kindParam = searchParams.get("kind");
  // Set by the checkout when it showed the auto-renew notice (see MoyasarPayForm's callback_url).
  const enableAutoRenew = searchParams.get("autoRenew") === "1";
  const kind: Kind = kindParam === "campaign_topup" || kindParam === "email_topup" ? kindParam : "subscription";
  const [problem, setProblem] = useState("");
  const [state, setState] = useState<"confirming" | "success" | "failed" | "pending">(
    paymentId && moyasarPaymentId ? "confirming" : "success"
  );
  const text = copy[lang];
  const kindText = text[kind];

  useEffect(() => {
    if (!paymentId || !moyasarPaymentId) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(confirmUrlByKind[kind], {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentId, moyasarPaymentId, enableAutoRenew })
        });
        const payload = await response.json().catch(() => ({})) as { outcome?: string; error?: string };
        if (cancelled) return;
        if (response.ok && (payload.outcome === "completed" || payload.outcome === "already_processed")) { setState("success"); return; }
        // Only the bank's own answer may say that nothing was charged. Anything else is still being checked.
        if (response.ok && payload.outcome && payload.outcome !== "pending") { setState("failed"); return; }
        if (response.status === 409) setProblem(payload.error || "");
        setState("pending");
      } catch {
        if (!cancelled) setState("pending");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paymentId, moyasarPaymentId, kind, enableAutoRenew]);

  // Never leave the visitor stuck on this page either outcome, same as the
  // embedded checkout (MoyasarPayForm) - give them time to read the result,
  // then send them back to the conversations view automatically.
  useEffect(() => {
    if (state === "confirming") return;
    const timer = window.setTimeout(() => router.push("/dashboard?view=inbox"), state === "success" ? 1500 : state === "failed" ? 2500 : 8000);
    return () => window.clearTimeout(timer);
  }, [state, router]);

  if (state === "confirming") return <p className="payment-note">{text.confirming}</p>;

  if (state === "failed" || state === "pending") {
    return (
      <>
        <h1>{state === "failed" ? kindText.failedHeading : text.pendingHeading}</h1>
        <p>{state === "failed" ? kindText.failedBody : problem || text.pendingBody}</p>
        <div className="test-actions">
          <Link className="primary-link" href="/dashboard?view=inbox">{text.backToDashboard}</Link>
        </div>
      </>
    );
  }

  return (
    <>
      <b className="success-payment">✓</b>
      <h1>{kindText.heading}</h1>
      <p>{kindText.body}</p>
      <div className="test-actions">
        <Link className="primary-link" href="/dashboard?view=inbox">{text.backToDashboard}</Link>
      </div>
    </>
  );
}

export default function BillingSuccess() {
  const [lang, setLang] = useStoredLanguage("ar");

  return (
    <main className="test-checkout" dir={lang === "ar" ? "rtl" : "ltr"}>
      <section>
        <div className="billing-lang-toggle" style={{ justifyContent: "center", marginBottom: 12 }}>
          <button type="button" aria-pressed={lang === "ar"} className={lang === "ar" ? "active" : ""} onClick={() => setLang("ar")}>العربية</button>
          <button type="button" aria-pressed={lang === "en"} className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>English</button>
        </div>
        <Suspense fallback={<p className="payment-note">{copy[lang].confirming}</p>}>
          <BillingSuccessStatus lang={lang} />
        </Suspense>
      </section>
    </main>
  );
}
