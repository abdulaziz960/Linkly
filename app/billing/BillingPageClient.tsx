"use client";

import { confirmDialog } from "../../lib/ui-dialogs";
import DialogHost from "../components/DialogHost";

import { EMPTY_DISPLAY, billingPlanName, type PricingDisplay } from "../../lib/pricing-display";
import InboxBackLink from "../dashboard/components/InboxBackLink";
import Image from "next/image";
import { useState } from "react";
import BillingClient from "./BillingClient";
import type { BusinessActivity } from "../../lib/business-activity";
import { useStoredLanguage } from "../useStoredLanguage";

type Plan = { id: string; name: string; monthlyPrice: number; employeeLimit: number; allowedChannels: string; messageQuota: number };
type Subscription = { plan: string; status: string; billingCycle?: string; createdAt?: string; renewalAt?: string; cancelledAt?: string; autoRenewEnabled?: number; savedCardLast4?: string; savedCardBrand?: string } | null;

/** After Shopify's approval page (app/api/billing/shopify/return). */
const shopifyResultText: Record<"ar" | "en", Record<string, string>> = {
  ar: { paid: "تم تفعيل اشتراكك عبر شوبيفاي.", pending: "لم يكتمل التأكيد من شوبيفاي بعد. سنفعّل الاشتراك تلقائيًا فور الموافقة.", declined: "لم تتم الموافقة على الاشتراك في شوبيفاي.", failed: "تعذر التحقق من الاشتراك في شوبيفاي. إن تمت الموافقة فسيُفعّل تلقائيًا خلال دقائق." },
  en: { paid: "Your subscription is active through Shopify.", pending: "Shopify hasn't confirmed yet. We'll activate the subscription as soon as it's approved.", declined: "The subscription wasn't approved in Shopify.", failed: "We couldn't verify the subscription with Shopify. If you approved it, it will activate within minutes." }
};

const copy = {
  ar: {
    stepLabel: "الخطوة 3 من 3",
    heading: "اختر الباقة المناسبة لفريقك",
    subheading: "اشتراك شهري مرن، ويمكنك تغيير الباقة لاحقًا.",
    currentPlan: "اشتراكك الحالي:",
    startDate: "بداية الاشتراك",
    renewalDate: "موعد التجديد القادم",
    expiredDate: "انتهى بتاريخ",
    cancelled: "ملغى",
    cancelledNotice: (date: string) => `تم إلغاء الاشتراك. وصولك مستمر حتى ${date}، ولن نرسل لك تذكيرات تجديد بعدها.`,
    cancelAction: "إلغاء الاشتراك",
    resumeAction: "تراجع عن الإلغاء",
    cancelConfirm: "سيبقى وصولك متاحًا حتى نهاية الفترة المدفوعة، ولن يتجدد الاشتراك تلقائيًا بعدها. متأكد؟",
    actionError: "تعذر تنفيذ الطلب",
    autoRenewOn: (card: string) => `التجديد التلقائي مفعّل${card ? ` - بطاقة تنتهي بـ ${card}` : ""}`,
    autoRenewDisable: "إيقاف التجديد التلقائي",
    autoRenewDisableConfirm: "سيتوقف الشحن التلقائي وسيتوجب عليك التجديد يدويًا كل شهر. متأكد؟",
    blockedSuspended: "تم إيقاف حسابك من فريق Linkly. اختر باقة وأكمل الدفع لإعادة تفعيله، أو تواصل معنا إذا كان هذا خطأ.",
    blockedTrialEnded: "انتهت فترتك التجريبية. اختر باقة وأكمل الدفع لمتابعة استخدام حسابك.",
    trialHelpTitle: "كيف كانت تجربتك؟",
    trialHelpBody: "بياناتك ومحادثاتك محفوظة وترجع بمجرد الاشتراك. إن احتجت مساعدة أو حبيت نحدد معك موعد اجتماع قصير، فنحن في خدمتك.",
    trialHelpButton: "راسلنا بالإيميل",
    trialHelpWhatsapp: "تواصل عبر واتساب",
    trialHelpWhatsappText: "مرحبًا، انتهت تجربتي في Linkly وأحتاج مساعدة أو موعد اجتماع.",
    blockedRenewalLapsed: "انتهت فترة اشتراكك المدفوعة ولم يتم التجديد. جدّد باقتك لمتابعة استخدام حسابك - بياناتك محفوظة بالكامل."
  },
  en: {
    stepLabel: "Step 3 of 3",
    heading: "Choose the right plan for your team",
    subheading: "A flexible monthly subscription — you can change your plan later.",
    currentPlan: "Your current subscription:",
    startDate: "Subscription start",
    renewalDate: "Next renewal due",
    expiredDate: "Ended on",
    cancelled: "Cancelled",
    cancelledNotice: (date: string) => `Subscription cancelled. Access continues until ${date}, and you won't get renewal reminders after that.`,
    cancelAction: "Cancel subscription",
    resumeAction: "Undo cancellation",
    cancelConfirm: "Access stays available until the end of the paid period, and it won't auto-renew after that. Are you sure?",
    actionError: "Couldn't complete the request",
    autoRenewOn: (card: string) => `Auto-renew is on${card ? ` - card ending in ${card}` : ""}`,
    autoRenewDisable: "Turn off auto-renew",
    autoRenewDisableConfirm: "Automatic charging will stop and you'll need to renew manually each month. Are you sure?",
    blockedSuspended: "Your account has been suspended by the Linkly team. Choose a plan and complete payment to reactivate it, or contact us if this is a mistake.",
    blockedTrialEnded: "Your trial period has ended. Choose a plan and complete payment to keep using your account.",
    trialHelpTitle: "How was your trial?",
    trialHelpBody: "Your data and conversations are safe and come back as soon as you subscribe. If you need help or would like a short meeting, we are at your service.",
    trialHelpButton: "Email us",
    trialHelpWhatsapp: "Chat on WhatsApp",
    trialHelpWhatsappText: "Hello, my Linkly trial has ended and I need help or a meeting.",
    blockedRenewalLapsed: "Your paid subscription period has ended and was not renewed. Renew your plan to keep using your account - all your data is intact."
  }
} as const;

function formatDate(value: string | undefined, lang: "ar" | "en") {
  if (!value) return "";
  const date = new Date(value);
  // A trial's start was saved as already-formatted text ("7 أكتوبر 2026، 3:30 م"), which Date cannot read: show it as saved.
  if (Number.isNaN(date.getTime())) return value.split(/[،,]/)[0].trim();
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-SA-u-nu-latn" : "en-US", { dateStyle: "medium", timeZone: "Asia/Riyadh" }).format(date);
}

function subscriptionStatusLabel(status: string, lang: "ar" | "en") {
  if (lang === "ar") return status;
  if (status === "نشط") return "Active";
  if (status === "تجربة") return "Trial";
  if (status === "متوقف") return "Suspended";
  return status;
}

export default function BillingPageClient({
  plans,
  subscription,
  expired,
  supportWhatsapp = "",
  isTestMode,
  branding,
  shopifyPrices = null,
  shopifyResult = "",
  scheduledPlan = null,
  activity = null,
  extraProjects = null,
  extraUsers = null,
  extraPrices = null,
  extraStorage = null,
  display = EMPTY_DISPLAY,
}: {
  plans: Plan[];
  subscription: Subscription;
  expired: boolean;
  /** Linkly's support WhatsApp number (digits, country code first); the WhatsApp option shows only when it is set. */
  supportWhatsapp?: string;
  isTestMode: boolean;
  branding: { name: string; logoDataUrl: string };
  shopifyPrices?: Record<string, number> | null;
  shopifyResult?: string;
  scheduledPlan?: { planName: string; billingCycle: string } | null;
  activity?: BusinessActivity | null;
  /** What the platform team renamed or rewrote for the plan cards (lib/pricing-display.ts). */
  display?: PricingDisplay;
  /** Multi-project accounts: projects bought beyond the plan and what they add to every payment (riyals per month, before tax). */
  extraStorage?: { gb: number; monthly: number } | null;
  extraProjects?: { count: number; unitPrice: number; monthly: number } | null;
  /** What one more user or workspace costs this account a month, before tax; adding them goes through the Linkly team. */
  extraPrices?: { user: number; workspace: number } | null;
  /** Users added beyond the plan by the platform team, and what they add to every payment (riyals per month, before tax). */
  extraUsers?: { count: number; unitPrice: number; monthly: number } | null;
}) {
  const [lang, setLang] = useStoredLanguage("ar");
  const text = copy[lang];
  const [cancelledAt, setCancelledAt] = useState(subscription?.cancelledAt || "");
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [autoRenewEnabled, setAutoRenewEnabled] = useState(Boolean(subscription?.autoRenewEnabled));
  const [autoRenewLoading, setAutoRenewLoading] = useState(false);
  const [autoRenewError, setAutoRenewError] = useState("");
  const blockedReason = expired
    ? subscription?.status === "متوقف"
      ? text.blockedSuspended
      : subscription?.status === "نشط"
        ? text.blockedRenewalLapsed
        : text.blockedTrialEnded
    : "";

  async function toggleCancel(action: "cancel" | "resume") {
    if (action === "cancel" && !(await confirmDialog(text.cancelConfirm, { tone: "danger" }))) return;
    setCancelLoading(true);
    setCancelError("");
    const response = await fetch("/api/billing/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action })
    });
    const payload = await response.json().catch(() => ({})) as { error?: string; subscription?: { cancelledAt?: string } };
    setCancelLoading(false);
    if (!response.ok) {
      setCancelError(payload.error || text.actionError);
      return;
    }
    setCancelledAt(payload.subscription?.cancelledAt || "");
  }

  async function disableAutoRenew() {
    if (!(await confirmDialog(text.autoRenewDisableConfirm))) return;
    setAutoRenewLoading(true);
    setAutoRenewError("");
    const response = await fetch("/api/billing/auto-renew", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "disable" })
    });
    const payload = await response.json().catch(() => ({})) as { error?: string };
    setAutoRenewLoading(false);
    if (!response.ok) {
      setAutoRenewError(payload.error || text.actionError);
      return;
    }
    setAutoRenewEnabled(false);
  }

  return (
    <main className="billing-page" dir={lang === "ar" ? "rtl" : "ltr"}>
      <DialogHost language={lang === "en" ? "en" : "ar"} />
      <header className="billing-header billing-main-header">
        <div className="billing-header-brand"><Image src={branding.logoDataUrl} alt={branding.name} width={64} height={35} unoptimized={branding.logoDataUrl.startsWith("data:")} /><b>{branding.name}</b></div>
        <div className="billing-lang-toggle">
          <button type="button" aria-pressed={lang === "ar"} className={lang === "ar" ? "active" : ""} onClick={() => setLang("ar")}>العربية</button>
          <button type="button" aria-pressed={lang === "en"} className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>English</button>
        </div>
        <InboxBackLink language={lang} className="billing-back" />
      </header>
      <section className="billing-hero">
        <span>{text.stepLabel}</span>
        <h1>{text.heading}</h1>
        <p>{text.subheading}</p>
        {blockedReason ? <div className="current-plan blocked">{blockedReason}</div> : null}
        {blockedReason === text.blockedTrialEnded ? (
          <div className="current-plan" data-testid="trial-help">
            <b>{text.trialHelpTitle}</b>
            <p>{text.trialHelpBody}</p>
            <a className="button secondary" href={`mailto:info@linklysa.io?subject=${encodeURIComponent(lang === "ar" ? "أحتاج مساعدة / موعد اجتماع" : "I need help / a meeting")}`}>{text.trialHelpButton}</a>
            {supportWhatsapp ? <a className="button secondary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${supportWhatsapp}?text=${encodeURIComponent(text.trialHelpWhatsappText)}`}>{text.trialHelpWhatsapp}</a> : null}
          </div>
        ) : null}
        {subscription ? (
          <div className="current-plan">
            {text.currentPlan} <b>{billingPlanName(subscription.plan, lang, display)}</b>
            <em>{cancelledAt ? text.cancelled : subscriptionStatusLabel(subscription.status, lang)}</em>
            {subscription.createdAt ? <span className="current-plan-date">{text.startDate}: {formatDate(subscription.createdAt, lang)}</span> : null}
            {subscription.renewalAt ? (
              <span className="current-plan-date">
                {expired ? text.expiredDate : text.renewalDate}: {formatDate(subscription.renewalAt, lang)}
              </span>
            ) : null}
          </div>
        ) : null}
        {subscription?.status === "نشط" && !expired ? (
          <div className="current-plan-cancel">
            {cancelledAt ? (
              <>
                <p className="current-plan-cancel-notice">{text.cancelledNotice(formatDate(subscription.renewalAt, lang))}</p>
                <button type="button" disabled={cancelLoading} onClick={() => toggleCancel("resume")}>{text.resumeAction}</button>
              </>
            ) : (
              <button type="button" className="current-plan-cancel-link" disabled={cancelLoading} onClick={() => toggleCancel("cancel")}>{text.cancelAction}</button>
            )}
            {cancelError ? <p className="billing-error">{cancelError}</p> : null}
          </div>
        ) : null}
        {autoRenewEnabled && !cancelledAt ? (
          <div className="current-plan-cancel">
            <p className="current-plan-autorenew-notice">{text.autoRenewOn(subscription?.savedCardLast4 || "")}</p>
            <button type="button" className="current-plan-cancel-link" disabled={autoRenewLoading} onClick={disableAutoRenew}>{text.autoRenewDisable}</button>
            {autoRenewError ? <p className="billing-error">{autoRenewError}</p> : null}
          </div>
        ) : null}
      </section>
      {scheduledPlan ? <p className="billing-success" role="status">{lang === "ar" ? `باقتك القادمة: ${billingPlanName(scheduledPlan.planName, "ar", display)} (${scheduledPlan.billingCycle}). سيكون التجديد القادم عليها، وتبقى باقتك الحالية كما هي حتى ذلك الحين. لتجديد الآن اختر هذه الباقة ودورة الفوترة.` : `Your next plan: ${billingPlanName(scheduledPlan.planName, "en", display)} (${scheduledPlan.billingCycle}). Your next renewal will be on it; your current plan stays as is until then. To renew now, choose this plan and billing cycle.`}</p> : null}
      {shopifyResult && shopifyResultText[lang][shopifyResult] ? <p className={shopifyResult === "paid" ? "billing-success" : "billing-error"} role="status">{shopifyResultText[lang][shopifyResult]}</p> : null}
      {extraStorage ? (
        <p className="billing-success" role="status">
          {lang === "ar" ? `مساحة تخزين إضافية: ${extraStorage.gb} جيجا = ${extraStorage.monthly} ريال شهريًا (قبل الضريبة) تُضاف إلى كل دفعة اشتراك. ` : `Extra storage: ${extraStorage.gb} GB = ${extraStorage.monthly} SAR per month (before tax), added to every subscription payment. `}
          <a href="/billing/storage">{lang === "ar" ? "إدارتها" : "Manage"}</a>
        </p>
      ) : null}
      {extraProjects && extraProjects.count > 0 ? (
        <p className="billing-success" role="status">
          {lang === "ar"
            ? `مساحات عمل إضافية في حسابك: ${extraProjects.count} × ${extraProjects.unitPrice} = ${extraProjects.monthly} ريال شهريًا (قبل الضريبة) تُضاف إلى سعر الباقة عند الدفع والتجديد، بنفس خصم الدورة.`
            : `Extra projects on your account: ${extraProjects.count} × ${extraProjects.unitPrice} = ${extraProjects.monthly} SAR per month (before tax), added to the plan price on every payment and renewal, with the same cycle discount.`}
        </p>
      ) : null}
      {extraUsers ? (
        <p className="billing-success" role="status">
          {lang === "ar"
            ? extraUsers.monthly > 0
              ? `مستخدمون إضافيون في حسابك: ${extraUsers.count} × ${extraUsers.unitPrice} = ${extraUsers.monthly} ريال شهريًا (قبل الضريبة) تُضاف إلى سعر الباقة عند الدفع والتجديد، بنفس خصم الدورة.`
              : `مستخدمون إضافيون في حسابك: ${extraUsers.count}، مجانًا.`
            : extraUsers.monthly > 0
              ? `Extra users on your account: ${extraUsers.count} × ${extraUsers.unitPrice} = ${extraUsers.monthly} SAR per month (before tax), added to the plan price on every payment and renewal, with the same cycle discount.`
              : `Extra users on your account: ${extraUsers.count}, free of charge.`}
        </p>
      ) : null}
      {extraPrices && supportWhatsapp ? (
        <section className="current-plan" data-testid="billing-extras" style={{ width: "fit-content", marginInline: "auto", marginBlockEnd: 24 }}>
          <b>{lang === "ar" ? "تحتاج أكثر من حد باقتك؟" : "Need more than your plan's limit?"}</b>
          <p>{lang === "ar"
            ? `المستخدم الإضافي ${extraPrices.user} ريال شهريًا، ومساحة العمل الإضافية ${extraPrices.workspace} ريال شهريًا (قبل الضريبة). نضيفها لك وتدخل في فاتورتك القادمة.`
            : `An extra user is ${extraPrices.user} SAR per month and an extra workspace is ${extraPrices.workspace} SAR per month (before tax). We add them for you, and they join your next invoice.`}</p>
          <a className="button secondary" target="_blank" rel="noopener noreferrer" href={`https://wa.me/${supportWhatsapp}?text=${encodeURIComponent(lang === "ar" ? "السلام عليكم، أبغى أضيف مستخدمين أو مساحات عمل لحسابي على لنكلي." : "Hello, I would like to add users or workspaces to my Linkly account.")}`}>{lang === "ar" ? "تواصل معنا" : "Contact us"}</a>
        </section>
      ) : null}
      <BillingClient plans={plans} currentPlan={subscription?.plan || ""} currentSubscription={subscription} lang={lang} isTestMode={isTestMode} shopifyPrices={shopifyPrices} activity={activity} display={display} />
    </main>
  );
}
