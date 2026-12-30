import { isValidVatNumber, normalizeVatNumber, saveTaxProfile } from "../../../lib/tax-profile";
import { NextRequest } from "next/server";
import { sendTrialSignupNotification } from "../../../lib/email";
import { createTenantWithSubscription } from "../../../lib/subscriptions";
import { getActivePlans } from "../../../lib/plans";
import { pickTrialPlan } from "../../../lib/trial-plan";
import { activityOfBusinessType, isPlanOpenForActivity } from "../../../lib/business-activity";
import { jsonError, jsonOk } from "../_utils/json";
import { consumeRateLimit, requestIdentifier } from "../../../lib/rate-limit";
import { isValidEmail, isValidSaudiPhone, isValidDisplayName } from "../../../lib/validation";

export const runtime = "nodejs";

/**
 * Public, unauthenticated self-serve trial signup from the landing page.
 * Creates a real tenant + login account immediately (starter plan, trial
 * status) instead of the old "we'll contact you" lead form.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    companyName?: string;
    businessType?: string;
    ownerName?: string;
    ownerEmail?: string;
    phone?: string;
    teamSize?: string;
    channels?: string[];
    website?: string;
    termsAccepted?: boolean;
    planId?: string;
    vatNumber?: string;
  } | null;

  const companyName = body?.companyName?.trim() || "";
  const businessType = body?.businessType?.trim() || "";
  const ownerName = body?.ownerName?.trim() || "";
  const ownerEmail = body?.ownerEmail?.trim() || "";
  const phone = body?.phone?.trim() || "";
  const teamSize = body?.teamSize?.trim() || "";
  const channels = Array.isArray(body?.channels) ? body.channels.filter((c) => typeof c === "string") : [];

  if (body?.website) return jsonOk({ message: "تم استلام الطلب" });
  const rateLimit = await consumeRateLimit("trial", requestIdentifier(request, ownerEmail), 3, 60 * 60 * 1000);
  if (!rateLimit.allowed) {
    return jsonError("تم تجاوز عدد المحاولات. حاول مرة أخرى لاحقاً", 429);
  }

  if (!companyName || !businessType || !ownerName || !ownerEmail || !phone) {
    return jsonError("عبّي اسم النشاط ونوع النشاط والاسم والبريد الإلكتروني ورقم الجوال", 400);
  }
  // The checkbox on the signup form already requires this, but that's only
  // a client-side gate - never trust it alone for something a consent
  // record depends on, same rule payment amounts follow in lib/moyasar.ts.
  if (!body?.termsAccepted) {
    return jsonError("يجب الموافقة على شروط الاستخدام وسياسة الخصوصية", 400);
  }
  if (companyName.length > 120 || ownerName.length > 100 || ownerEmail.length > 254 || phone.length > 30) {
    return jsonError("بعض البيانات المدخلة أطول من الحد المسموح", 400);
  }
  if (!isValidEmail(ownerEmail)) return jsonError("أدخل بريداً إلكترونياً صحيحاً", 400);
  if (!isValidSaudiPhone(phone)) return jsonError("أدخل رقم جوال سعودي صحيح (مثال: 05XXXXXXXX)", 400);
  if (!isValidDisplayName(companyName)) return jsonError("أدخل اسم نشاط تجاري صحيح (حرفين على الأقل)", 400);
  if (!isValidDisplayName(ownerName)) return jsonError("أدخل اسمك الكامل (حرفين على الأقل)", 400);
  const allowedChannels = new Set(["whatsapp", "instagram", "telegram", "email", "tiktok"]);
  if (channels.some((channel) => !allowedChannels.has(channel))) return jsonError("إحدى القنوات المختارة غير صالحة", 400);
  const businessTypeLabels: Record<string, string> = {
    real_estate: "عقار وتطوير عقاري",
    retail: "متاجر وتجزئة",
    ecommerce: "متجر إلكتروني",
    restaurant: "مطاعم ومقاهي",
    healthcare: "عيادات وصحة",
    beauty: "صالونات وتجميل",
    education: "تعليم وتدريب",
    car_dealer: "معارض السيارات",
    automotive: "سيارات وخدماتها",
    travel: "سفر وسياحة",
    professional_services: "خدمات مهنية",
    online_seller: "بيع أونلاين بدون متجر",
    other: "نشاط آخر"
  };
  if (!businessTypeLabels[businessType]) return jsonError("اختر نوع نشاط صحيح", 400);
  // Optional: the business's own VAT number for its invoices (kept only when it is a valid one).
  const vatNumber = normalizeVatNumber(body?.vatNumber);
  if (vatNumber && !isValidVatNumber(vatNumber)) return jsonError("الرقم الضريبي يتكون من 15 رقمًا ويبدأ وينتهي بالرقم 3، أو اتركه فارغًا", 400);

  const plans = await getActivePlans();
  // The plan the visitor chose on the pricing page is the one they trial (enterprise excluded).
  // Each kind of business starts at its own package: a cheaper one asked for is raised to the first one open to it.
  const activity = activityOfBusinessType(businessType);
  const openPlans = plans.filter((plan) => isPlanOpenForActivity(plan.name, activity));
  const starterPlan = pickTrialPlan(openPlans.length ? openPlans : plans, typeof body?.planId === "string" ? body.planId : undefined);

  const signupDetails = [
    phone ? `جوال: ${phone}` : null,
    `نوع النشاط: ${businessTypeLabels[businessType]}`,
    teamSize ? `حجم الفريق: ${teamSize}` : null,
    channels.length ? `قنوات: ${channels.join("، ")}` : null
  ].filter(Boolean);

  try {
    const { inviteDelivery, subscription, created } = await createTenantWithSubscription({
      companyName,
      ownerName,
      ownerEmail,
      businessType,
      plan: starterPlan?.name || "باقة البداية",
      status: "تجربة",
      amount: 0,
      billingCycle: "تجربة 3 أيام",
      renewalAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      adminName: `تسجيل ذاتي من صفحة الهبوط${signupDetails.length ? ` (${signupDetails.join(" · ")})` : ""}`
    });

    if (created && subscription) {
      if (vatNumber) await saveTaxProfile(subscription.tenantId, { vatNumber, address: "" }).catch(() => null);
      // A notification failure must not turn a committed signup into an error.
      try {
        const sent = await sendTrialSignupNotification({ tenantId: subscription.tenantId, companyName, ownerName, ownerEmail: ownerEmail.toLowerCase() });
        if (!sent) console.warn("Trial signup notification delivery failed", { tenantId: subscription.tenantId });
      } catch {
        console.warn("Trial signup notification delivery failed", { tenantId: subscription.tenantId });
      }
    }

    return jsonOk({
      // In dev, always hand back the link (no inbox to check). In production,
      // only when the real email failed to send - otherwise the customer's
      // own inbox is the delivery channel and there's no reason to put a
      // live activation link in a network response. Without this fallback a
      // production email-provider outage leaves a brand-new signup with no
      // way at all to activate their account (see the Resend domain-verification
      // incident this guarded against). Never for an account that already existed: whoever typed its email here
      // may be a stranger, and the link sets that account's password.
      activationUrl: process.env.NODE_ENV !== "production" || (created && !inviteDelivery.sent) ? inviteDelivery.activationUrl : undefined,
      emailSent: inviteDelivery.sent,
      message: inviteDelivery.message
    });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "تعذر إنشاء الحساب، حاول مرة أخرى", 400);
  }
}
