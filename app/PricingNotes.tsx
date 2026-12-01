import s from "./page.module.css";

/**
 * What the prices cover, stated as the product actually behaves:
 * - trial: app/api/trial/route.ts (3 days from signup, no card, on the chosen plan;
 *   the enterprise plan is quote-only, lib/trial-plan.ts); when it ends the workspace
 *   is locked to /billing (lib/auth.ts).
 * - marketing messages: credited to the campaign balance on each confirmed
 *   subscription payment (x12 for yearly), spent only by campaign sends; an empty
 *   balance stops the rest of a campaign (lib/campaign-engine.ts), and the balance can
 *   be topped up (app/api/campaigns/balance).
 * - Meta fees: billed by Meta to the payment method on the business's own WhatsApp
 *   Business Account, never through Linkly (lib/whatsapp-billing.ts).
 * Prices are without VAT (VatNote under the price lists); 15% is added at the payment page.
 */
const notes = {
  ar: {
    title: "ماذا تشمل الأسعار؟",
    items: [
      ["التجربة المجانية", "3 أيام تبدأ عند إنشاء الحساب، على الباقة التي تختارها (عدا «صمم باقتك»)، بدون بطاقة دفع. عند انتهائها تختار باقة وتدفع الاشتراك لمواصلة استخدام لوحة التحكم."],
      ["الرسائل التسويقية", "رصيد لرسائل الحملات التي ترسلها من لنكلي، ولا يُخصم منه الرد على محادثات العملاء. يُضاف مع كل دفعة اشتراك (رصيد 12 شهرًا مع الدفع السنوي). إذا نفد الرصيد يتوقف إرسال بقية الحملة حتى تشحن رصيدًا إضافيًا أو يتجدد اشتراكك."],
      ["المبلغ والفواتير", "الأسعار المعروضة غير شاملة ضريبة القيمة المضافة. توضح صفحة الدفع المبلغ المطلوب وأي ضريبة مضافة قبل تأكيد العملية. بعد الدفع تصدر فاتورة اشتراك أو إيصال دفع بحسب نوع العملية."],
      ["رسوم Meta لواتساب", "رسوم رسائل واتساب التي تفرضها Meta غير مشمولة في الباقة، وتدفعها لـ Meta مباشرة عبر وسيلة الدفع في حساب واتساب للأعمال الخاص بك. منذ 1 أكتوبر 2026 تشمل هذه الرسوم رسائل القوالب، ورسائل الرد داخل نافذة 24 ساعة بعد أول 1,000 رسالة مجانية شهريًا لكل رقم، مع استثناءات تحددها Meta. أضف وسيلة دفع في حسابك حتى لا تتوقف الرسائل المدفوعة."],
      ["ربط القنوات وخدمة التجهيز", "نساعدك في ربط قنواتك بحساباتك الحالية ضمن اشتراكك. أما خدمة التجهيز الاختيارية (500 ريال مرة واحدة) فهي لمن ليس لديه حساب فيسبوك أو Meta للأعمال: ننشئ الحساب ونربط واتساب للأعمال بالكامل."]
    ]
  },
  en: {
    title: "What do the prices cover?",
    items: [
      ["Free trial", "3 days starting when you create your account, on the plan you pick (except “Build your plan”), with no card. When it ends, you choose a plan and pay to keep using the dashboard."],
      ["Marketing messages", "An allowance for the campaign messages you send from Linkly; replying to customer conversations never uses it. It is added with each subscription payment (12 months’ worth with yearly billing). If it runs out, the rest of a campaign stops sending until you top up or your subscription renews."],
      ["Payment and invoices", "Displayed prices exclude VAT. The payment page shows the amount due and any added VAT before you confirm. After payment, a subscription invoice or payment receipt is issued according to the transaction type."],
      ["Meta fees for WhatsApp", "WhatsApp message fees charged by Meta are not included in the plan; you pay them to Meta directly through the payment method on your own WhatsApp Business Account. Since 1 October 2026 they cover template messages, and replies inside the 24-hour window after the first 1,000 free messages per number each month, with exceptions set by Meta. Add a payment method to your account so paid messages keep being delivered."],
      ["Channel connection and setup service", "We help you connect your channels to your existing accounts as part of your subscription. The optional setup service (500 SAR one time) is for businesses without a Facebook or Meta Business account: we create the account and connect WhatsApp Business end to end."]
    ]
  }
} as const;

export default function PricingNotes({ lang }: { lang: "ar" | "en" }) {
  const text = notes[lang];
  return (
    <section className={s.pricingNotes} aria-labelledby={`pricing-notes-${lang}`}>
      <h3 id={`pricing-notes-${lang}`}>{text.title}</h3>
      <dl>
        {text.items.map(([term, detail]) => <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>)}
      </dl>
    </section>
  );
}
