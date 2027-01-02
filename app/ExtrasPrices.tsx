import { getExtraPrices } from "../lib/extras-price-store";
import { DEFAULT_EXTRA_PRICE_SAR } from "../lib/extras-pricing";
import { getGbPrice } from "../lib/storage-usage";
import s from "./page.module.css";
import p from "./product-pages.module.css";

const copy = {
  ar: {
    title: "إضافات فوق باقتك",
    intro: "تحتاج أكثر من حد باقتك؟ زد اللي تحتاجه بدون ما تغيّر الباقة.",
    price: (value: number) => `${value} ريال شهريًا`,
    user: ["مستخدم إضافي", "موظف جديد فوق عدد المستخدمين في باقتك."],
    workspace: ["مساحة عمل إضافية", "مشروع أو فرع مستقل بمحادثاته وعملائه وقنواته، تحت نفس الحساب."],
    storage: ["مساحة تخزين إضافية", "لكل جيجا فوق مساحة باقتك."],
    note: "الأسعار قبل ضريبة القيمة المضافة، وتُضاف إلى فاتورة اشتراكك."
  },
  en: {
    title: "Add-ons beyond your plan",
    intro: "Need more than your plan's limit? Add what you need without changing plan.",
    price: (value: number) => `${value} SAR per month`,
    user: ["Extra user", "One more team member beyond the users in your plan."],
    workspace: ["Extra workspace", "A separate project or branch with its own conversations, customers and channels, under the same account."],
    storage: ["Extra storage", "For each GB beyond your plan's storage."],
    note: "Prices exclude VAT and are added to your subscription invoice."
  }
} as const;

/** What can be added beyond a plan and its usual price, read live from the admin panel's settings. */
export default async function ExtrasPrices({ lang }: { lang: "ar" | "en" }) {
  const text = copy[lang];
  const [prices, gbPrice] = await Promise.all([
    getExtraPrices().catch(() => ({ user: DEFAULT_EXTRA_PRICE_SAR, workspace: DEFAULT_EXTRA_PRICE_SAR })),
    getGbPrice().catch(() => 0)
  ]);
  const items = [
    { name: text.user, price: prices.user },
    { name: text.workspace, price: prices.workspace },
    ...(gbPrice > 0 ? [{ name: text.storage, price: gbPrice }] : [])
  ];
  return (
    <div id="extras" style={{ marginTop: 56 }}>
      <div className={s.intro}><h2>{text.title}</h2><p>{text.intro}</p></div>
      <div className={`${s.featureGrid} ${items.length === 3 ? p.three : p.two}`}>
        {items.map(({ name: [title, detail], price }) => <article key={title}><h3>{title}</h3><p><b>{text.price(price)}</b></p><p>{detail}</p></article>)}
      </div>
      <p className={p.center} style={{ marginTop: 28 }}><small>{text.note}</small></p>
    </div>
  );
}
