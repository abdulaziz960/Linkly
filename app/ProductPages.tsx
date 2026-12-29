import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import HtmlLangSync from "./HtmlLangSync";
import JsonLd from "./JsonLd";
import LandingNav from "./LandingNav";
import SiteFooter from "./SiteFooter";
import HowJourney from "./landing/HowJourney";
import { DEFAULT_PAGE_SEO } from "../lib/page-seo-defaults";
import { FEATURE_GROUPS, START_STEPS } from "../lib/product-page-content";
import { STORE_INTEGRATION_SUMMARY } from "../lib/product-availability";
import { localizedSolutions, solutionPath } from "../lib/solution-content";
import { getPublicSolutions } from "../lib/solution-store";
import s from "./page.module.css";
import c from "./landing/landing.module.css";
import p from "./product-pages.module.css";

export type Lang = "ar" | "en";
type PagePath = "/features" | "/how-it-works" | "/app";

const prefix = (lang: Lang, path: string) => (lang === "en" ? `/en${path}` : path);

function metadata(lang: Lang, path: PagePath): Metadata {
  const url = prefix(lang, path);
  const seo = DEFAULT_PAGE_SEO[url];
  return {
    title: { absolute: seo.metaTitle },
    description: seo.metaDescription,
    alternates: { canonical: url, languages: { "ar-SA": path, en: `/en${path}`, "x-default": path } },
    openGraph: { title: seo.ogTitle, description: seo.ogDescription, url, type: "website", locale: lang === "ar" ? "ar_SA" : "en_US", images: ["/opengraph-image?v=3"] }
  };
}
export const featuresMetadata = (lang: Lang) => metadata(lang, "/features");
export const howMetadata = (lang: Lang) => metadata(lang, "/how-it-works");
export const appMetadata = (lang: Lang) => metadata(lang, "/app");

const shared = {
  ar: { home: "الرئيسية", cta: "ابدأ تجربتك مجانًا", ctaTitle: "جرّبه على محادثات نشاطك", ctaCopy: "3 أيام مجانًا، وبدون بطاقة دفع." },
  en: { home: "Home", cta: "Start your free trial", ctaTitle: "Try it on your own conversations", ctaCopy: "3 days free, no card required." }
} as const;

export function Shell({ lang, path, name, mobileCta, children }: { lang: Lang; path: PagePath; name: string; /** The button that stays at the foot of the phone screen; the free trial when left out. */ mobileCta?: ReactNode; children: ReactNode }) {
  const text = shared[lang];
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: text.home, item: `https://linklysa.io${lang === "en" ? "/en" : ""}` },
      { "@type": "ListItem", position: 2, name, item: `https://linklysa.io${prefix(lang, path)}` }
    ]
  };
  return (
    <div className={s.page} dir={lang === "en" ? "ltr" : "rtl"} lang={lang}>
      <JsonLd data={jsonLd} />
      {lang === "en" ? <HtmlLangSync lang="en" dir="ltr" /> : null}
      <LandingNav lang={lang} skipTo="main-content" switchHref={lang === "en" ? path : `/en${path}`} />
      <main id="main-content" tabIndex={-1}>
        {children}
        <section className={s.finalCta}>
          <div><h2>{text.ctaTitle}</h2><p>{text.ctaCopy}</p></div>
          <div><Link href="/signup" data-primary-cta="true">{text.cta}</Link></div>
        </section>
      </main>
      <SiteFooter lang={lang} />
      {mobileCta ?? <Link className={s.mobileCta} href="/signup">{text.cta}</Link>}
    </div>
  );
}

const featuresCopy = {
  ar: { name: "المميزات", h1: "كل اللي يحتاجه فريقك عشان ما تضيع محادثة", intro: "صندوق واحد لقنواتك، ومعه أدوات التوزيع والرد الآلي والحملات والتقارير. اختر القسم اللي يهمك.", jump: "أقسام المميزات", plans: "تختلف المميزات وحدودها حسب باقتك.", compare: "قارن الباقات" },
  en: { name: "Features", h1: "Everything your team needs so no conversation gets lost", intro: "One inbox for your channels, with routing, auto-reply, campaigns and reports built in. Jump to the part you care about.", jump: "Feature groups", plans: "Features and their limits depend on your plan.", compare: "Compare plans" }
} as const;

export function FeaturesPage({ lang }: { lang: Lang }) {
  const text = featuresCopy[lang];
  const groups = FEATURE_GROUPS[lang];
  return (
    <Shell lang={lang} path="/features" name={text.name}>
      <section className={s.section} style={{ paddingBlock: 0 }}>
        <div className={p.head}>
          <h1>{text.h1}</h1>
          <p>{text.intro}</p>
          <nav className={p.jump} aria-label={text.jump}>{groups.map((group) => <a key={group.id} href={`#${group.id}`}>{group.title}</a>)}</nav>
        </div>
        {groups.map((group) => (
          <section key={group.id} id={group.id} className={p.group}>
            <div><h2>{group.title}</h2><p>{group.copy}</p></div>
            <div className={p.items}>
              {group.items.map(([title, body]) => <article key={title}><h3>{title}</h3><p>{body}</p></article>)}
              {group.id === "stores" ? <p className={p.note}>{STORE_INTEGRATION_SUMMARY[lang]}</p> : null}
            </div>
          </section>
        ))}
        <p className={p.more} style={{ paddingBlockEnd: 60 }}>{text.plans} <Link href={prefix(lang, "/pricing")}>{text.compare}</Link></p>
      </section>
    </Shell>
  );
}

const howCopy = {
  ar: {
    name: "طريقة العمل", h1: "من إنشاء الحساب إلى أول رد، في أربع خطوات", intro: "تبدأ بنفسك، ونساعدك في الربط إذا احتجت.",
    readyTitle: "جهّز هذي قبل ما تبدأ", readyCopy: "التجربة 3 أيام وتبدأ من إنشاء الحساب، فالتجهيز قبلها يكسبك وقت.",
    ready: ["صلاحية المسؤول على حساب ميتا للأعمال إذا بتربط واتساب أو إنستقرام أو فيسبوك.", "رقم واتساب اللي بتستخدمه. لا تفصل رقم شغال قبل ما تراجع معنا خطوات ربطه.", "أسماء الموظفين ودور كل واحد منهم.", "أكثر الأسئلة اللي تتكرر عليك، عشان تجهزها كردود سريعة."],
    dayTitle: "وش يصير لما يراسلك عميل", daySteps: [["توصل الرسالة", "تطلع في الصندوق مع اسم القناة وسجل العميل، من أي قناة ربطتها."], ["تروح للشخص المناسب", "يستلمها موظف أو فريق، أو يبدأ الرد الآلي إذا فعّلته."], ["يتم الرد والمتابعة", "يرد الموظف من نفس الشاشة، ويحط وسم أو يحولها إذا احتاج."], ["تنحل وتنقاس", "تتقفل المحادثة، وتدخل سرعة الرد والأداء في تقاريرك."]],
    guides: "أدلة الربط حسب قناتك ونشاطك", meeting: "تبي أحد يشرح لك؟", meetingLink: "احجز موعد مع فريقنا"
  },
  en: {
    name: "How it works", h1: "From creating your account to your first reply, in four steps", intro: "You can start on your own, and we help with the connection if you need it.",
    readyTitle: "Have these ready before you start", readyCopy: "The trial lasts 3 days from the moment you create the account, so preparing first saves you time.",
    ready: ["Administrator access to your Meta business account if you will connect WhatsApp, Instagram or Facebook.", "The WhatsApp number you will use. Do not disconnect a working number before reviewing the steps with us.", "Your employees' names and each one's role.", "The questions customers ask most, to save as quick replies."],
    dayTitle: "What happens when a customer writes to you", daySteps: [["The message arrives", "It appears in the inbox with its channel and the customer's record, from any channel you connected."], ["It goes to the right person", "An employee or a team takes it, or the auto-reply starts if you turned it on."], ["Reply and follow-up", "The employee replies from the same screen, and tags it or hands it over if needed."], ["Resolved and measured", "The conversation closes, and response speed and performance go into your reports."]],
    guides: "Connection guides for your channel and business", meeting: "Would you like someone to walk you through it?", meetingLink: "Book a meeting with our team"
  }
} as const;

export async function HowItWorksPage({ lang }: { lang: Lang }) {
  const text = howCopy[lang];
  const guides = localizedSolutions(await getPublicSolutions(), lang);
  return (
    <Shell lang={lang} path="/how-it-works" name={text.name}>
      <section className={`${s.section} ${c.howSection}`} id="steps">
        <div className={`${p.head} ${p.center}`} style={{ paddingBlockStart: 0 }}><h1>{text.h1}</h1><p>{text.intro}</p></div>
        <HowJourney lang={lang} steps={START_STEPS[lang]} />
      </section>
      <section className={`${s.section} ${p.ready}`}>
        <div className={s.intro} style={{ marginBlockEnd: 0 }}><h2>{text.readyTitle}</h2><p>{text.readyCopy}</p></div>
        <ul role="list">{text.ready.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
      <section className={s.section} style={{ paddingBlockStart: 0 }}>
        <div className={s.intro}><h2>{text.dayTitle}</h2></div>
        <StepRow steps={text.daySteps} />
      </section>
      <section className={s.section} style={{ paddingBlockStart: 0 }}>
        <div className={s.intro}><h2>{text.guides}</h2></div>
        <div className={s.featureGrid}>{guides.map((guide) => <article key={guide.slug}><h3><Link href={solutionPath(guide.slug, lang)}>{guide.content.title}</Link></h3><p>{guide.content.description}</p></article>)}</div>
        <p className={p.more}>{text.meeting} <Link href={prefix(lang, "/meeting")}>{text.meetingLink}</Link></p>
      </section>
    </Shell>
  );
}

/** Four short numbered steps in a row; the home page uses it too. */
export function StepRow({ steps }: { steps: readonly (readonly [string, string])[] }) {
  return <ol className={p.steps}>{steps.map(([title, body], index) => <li key={title}><b aria-hidden="true">{index + 1}</b><h3>{title}</h3><p>{body}</p></li>)}</ol>;
}

/** The home page's "before and after" lists. */
export function BeforeAfter({ before, after }: { before: { title: string; items: readonly string[] }; after: { title: string; items: readonly string[] } }) {
  return <div className={p.compare}>{[before, after].map((side) => <article key={side.title}><h3>{side.title}</h3><ul role="list">{side.items.map((item) => <li key={item}>{item}</li>)}</ul></article>)}</div>;
}

export function MoreLink({ href, center, children }: { href: string; center?: boolean; children: ReactNode }) {
  return <p className={center ? `${p.more} ${p.center}` : p.more}><Link href={href}>{children}</Link></p>;
}
