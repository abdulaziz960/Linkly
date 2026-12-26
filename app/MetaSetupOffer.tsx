import Link from "next/link";
import s from "./page.module.css";

const copy = {
  ar: {
    unit: ["ريال", "مرة واحدة"],
    title: "ما عندك حساب فيسبوك أو ميتا للأعمال؟",
    text: "نجهز لك الحساب وربط واتساب للأعمال بالكامل — إضافة اختيارية.",
    link: "اعرف التفاصيل",
    href: "/contact",
    note: "رسوم الخدمة تدفع مرة واحدة ولا تشمل رسوم ميتا أو أي رسوم طرف ثالث إن وجدت."
  },
  en: {
    unit: ["SAR", "one time"],
    title: "Don't have a Facebook account or Meta Business Manager?",
    text: "We set up the account and connect WhatsApp Business for you, end to end — an optional add-on.",
    link: "See details",
    href: "/en/contact",
    note: "The service fee is paid once and doesn't include Meta fees or any third-party provider fees, if any."
  }
} as const;

/** The optional one-time setup service, shown under the plans on the pricing page. */
export default function MetaSetupOffer({ lang }: { lang: "ar" | "en" }) {
  const text = copy[lang];
  return (
    <div className={s.metaSetup}>
      <span className={s.metaSetupGlow} aria-hidden="true" />
      <div className={s.metaSetupBadge}><b>500</b><span>{text.unit[0]}<br />{text.unit[1]}</span></div>
      <div className={s.metaSetupBody}>
        <h2>{text.title}</h2>
        <p>{text.text} <Link className={s.metaSetupLink} href={text.href}>{text.link}</Link></p>
        <p className={s.metaSetupNote}>{text.note}</p>
      </div>
    </div>
  );
}
