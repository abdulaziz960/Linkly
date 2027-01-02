import type { Metadata } from "next";
import Link from "next/link";
import LandingNav from "./LandingNav";
import PricingByActivity from "./PricingByActivity";
import { shownPlanName } from "../lib/pricing-display";
import { getPricingDisplay } from "../lib/pricing-display-store";
import ExtrasPrices from "./ExtrasPrices";
import PricingNotes from "./PricingNotes";
import MetaSetupOffer from "./MetaSetupOffer";
import SiteFooter from "./SiteFooter";
import JsonLd from "./JsonLd";
import HtmlLangSync from "./HtmlLangSync";
import { getActivePlansForLanding } from "../lib/plans";
import { getFaqs } from "../lib/faq-store";
import { planFeatures } from "../lib/plan-features";
import { localizedSolutions, solutionPath } from "../lib/solution-content";
import { getPublicSolutions } from "../lib/solution-store";
import { landingText } from "./LandingText";
import s from "./page.module.css";
import c from "./landing/landing.module.css";

type Lang = "ar" | "en";

const copy = {
  ar: {
    title: "أسعار Linkly | باقات صندوق واتساب وإنستقرام الموحد",
    kicker: "الأسعار",
    h1: "أسعار Linkly: باقة واضحة لكل مرحلة من نمو فريقك",
    intro: "ابدأ بتجربة مجانية لمدة 3 أيام بدون بطاقة دفع، ثم اختر السعة والأدوات المناسبة لفريقك. الأسعار شهرية وسنوية وبدون ضريبة القيمة المضافة.",
    metaDescription: (low: string, high: string) => `أسعار Linkly لصندوق واتساب وإنستقرام الموحّد: باقات من ${low} إلى ${high} ريال شهريًا، تجربة مجانية 3 أيام، وفرق الباقات من حيث الموظفين والقنوات والحملات.`,
    faqKicker: "الأسئلة الشائعة",
    faqTitle: "أسئلة عن الأسعار والباقات",
    moreKicker: "أدلة عملية",
    moreTitle: "قبل أن تختار، اقرأ كيف يُستخدم Linkly",
    ctaTitle: "جرّب الباقة المناسبة مجانًا لمدة 3 أيام",
    cta: "ابدأ تجربتك مجانًا",
    mobileCta: "ابدأ تجربتك مجانًا",
    blog: "المدونة",
    faq: "الأسئلة الشائعة",
    crumbs: ["الرئيسية", "الأسعار"]
  },
  en: {
    title: "Linkly Pricing | Shared WhatsApp and Instagram Inbox Plans",
    kicker: "PRICING",
    h1: "Linkly pricing: a clear plan for every stage of your team's growth",
    intro: "Start with a free 3-day trial with no card, then choose the capacity and tools your team needs. Prices are monthly or yearly and exclude VAT.",
    metaDescription: (low: string, high: string) => `Linkly pricing for a shared WhatsApp and Instagram inbox: plans from ${low} to ${high} SAR per month, a free 3-day trial, and how plans differ in agents and channels.`,
    faqKicker: "FAQ",
    faqTitle: "Questions about pricing and plans",
    moreKicker: "PRACTICAL GUIDES",
    moreTitle: "Before you choose, read how Linkly is used",
    ctaTitle: "Try the right plan free for 3 days",
    cta: "Start your free trial",
    mobileCta: "Start your free trial",
    blog: "Blog",
    faq: "FAQ",
    crumbs: ["Home", "Pricing"]
  }
} as const;

async function loadPlans() {
  const dbPlans = await getActivePlansForLanding();
  const prices = dbPlans.filter((plan) => !planFeatures[plan.name]?.custom).map((plan) => plan.monthlyPrice).filter((price) => price > 0);
  return {
    dbPlans,
    low: prices.length ? String(Math.min(...prices)) : "199",
    high: prices.length ? String(Math.max(...prices)) : "1599"
  };
}

export async function pricingMetadata(lang: Lang): Promise<Metadata> {
  const text = copy[lang];
  const { low, high } = await loadPlans();
  const path = lang === "en" ? "/en/pricing" : "/pricing";
  const description = text.metaDescription(low, high);
  return {
    title: { absolute: text.title },
    description,
    alternates: { canonical: path, languages: { "ar-SA": "/pricing", en: "/en/pricing", "x-default": "/pricing" } },
    openGraph: { title: text.title, description, url: path, type: "website", locale: lang === "ar" ? "ar_SA" : "en_US", images: ["/opengraph-image?v=3"] },
    twitter: { card: "summary_large_image", title: text.title, description, images: ["/opengraph-image?v=3"] }
  };
}

export default async function PricingPage({ lang }: { lang: Lang }) {
  // The headline, intro and section headings can be replaced from the admin panel (lib/landing-slots.ts: PRICING_SLOTS).
  const built = copy[lang];
  const text = {
    ...built,
    h1: await landingText(lang, built.h1),
    intro: await landingText(lang, built.intro),
    faqTitle: await landingText(lang, built.faqTitle),
    moreKicker: await landingText(lang, built.moreKicker),
    moreTitle: await landingText(lang, built.moreTitle),
    ctaTitle: await landingText(lang, built.ctaTitle)
  };
  const [{ dbPlans, low, high }, faqs, display] = await Promise.all([loadPlans(), getFaqs(lang), getPricingDisplay()]);
  const home = lang === "en" ? "/en" : "/";
  const path = lang === "en" ? "/en/pricing" : "/pricing";
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Linkly",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Web",
        url: `https://linklysa.io${path}`,
        offers: dbPlans.filter((plan) => plan.monthlyPrice > 0 && !planFeatures[plan.name]?.custom).map((plan) => ({
          "@type": "Offer",
          name: shownPlanName(plan.name, lang, display),
          price: String(plan.monthlyPrice),
          priceCurrency: "SAR",
          priceSpecification: { "@type": "UnitPriceSpecification", price: String(plan.monthlyPrice), priceCurrency: "SAR", unitCode: "MON", valueAddedTaxIncluded: false }
        }))
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: text.crumbs[0], item: `https://linklysa.io${home === "/" ? "" : home}` },
          { "@type": "ListItem", position: 2, name: text.crumbs[1], item: `https://linklysa.io${path}` }
        ]
      }
    ]
  };

  return (
    <div className={s.page} dir={lang === "en" ? "ltr" : "rtl"} lang={lang}>
      <JsonLd data={jsonLd} />
      {lang === "en" ? <HtmlLangSync lang="en" dir="ltr" /> : null}
      <LandingNav lang={lang} skipTo="main-content" switchHref={lang === "en" ? "/pricing" : "/en/pricing"} />
      <main id="main-content" tabIndex={-1}>
        <section className={`${s.section} ${s.pricing} ${c.dotGrid}`} id="pricing">
          <div className={s.intro}>
            <span>{text.kicker}</span>
            <h1>{text.h1}</h1>
            <p>{text.intro}</p>
          </div>
          <PricingByActivity plans={dbPlans} lang={lang} />
          <ExtrasPrices lang={lang} />
          <PricingNotes lang={lang} />
          <MetaSetupOffer lang={lang} />
        </section>
        <section className={`${s.section} ${s.faq}`} id="faq">
          <div className={s.intro}><span>{text.faqKicker}</span><h2>{text.faqTitle}</h2></div>
          <div>{faqs.slice(0, 6).map(([question, answer], index) => <details key={question} open={index < 2}><summary>{question}<span>+</span></summary><p>{answer}</p></details>)}</div>
          <p><Link href={lang === "en" ? "/en/faq" : "/faq"}>{text.faq}</Link> · <Link href={lang === "en" ? "/en/blog" : "/blog"}>{text.blog}</Link></p>
        </section>
        <section className={s.section} id="guides">
          <div className={s.intro}><span>{text.moreKicker}</span><h2>{text.moreTitle}</h2></div>
          <div className={s.featureGrid}>
            {localizedSolutions(await getPublicSolutions(), lang).map((solution) => <article key={solution.slug}><h3><Link href={solutionPath(solution.slug, lang)}>{solution.content.title}</Link></h3><p>{solution.content.description}</p></article>)}
          </div>
        </section>
        <section className={s.finalCta}>
          <div>
            <h2>{text.ctaTitle}</h2>
            <Link href="/signup" data-primary-cta="true">{text.cta}</Link>
          </div>
        </section>
      </main>
      <SiteFooter lang={lang} />
      <Link className={s.mobileCta} href="/signup">{text.mobileCta}</Link>
    </div>
  );
}
