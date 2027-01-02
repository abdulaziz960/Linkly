import type { Metadata } from "next";
import T, { landingText } from "../LandingText";
import { applyPageSeo } from "../../lib/page-seo";
import Image from "next/image";
import Link from "next/link";
import logo from "../../public/assets/linkly-logo.png";
import LandingNav from "../LandingNav";
import MobileCtaVisibility from "../MobileCtaVisibility";
import HtmlLangSync from "../HtmlLangSync";
import WhatsAppCta from "../WhatsAppCta";
import ExtrasPrices from "../ExtrasPrices";
import GooglePlayBadge from "../GooglePlayBadge";
import s from "../page.module.css";
import p from "../product-pages.module.css";
import c from "../landing/landing.module.css";
import ThreadHero from "../landing/ThreadHero";
import HeroScene from "../landing/HeroScene";
import ProductStory from "../landing/ProductStory";
import ChannelHub from "../landing/ChannelHub";
import CustomerLogos from "../landing/CustomerLogos";
import cl from "../landing/customerLogos.module.css";
import { BeforeAfter, MoreLink, StepRow } from "../ProductPages";
import { START_STEPS } from "../../lib/product-page-content";
import { planFeatures } from "../../lib/plan-features";
import { getActivePlansForLanding } from "../../lib/plans";
import { getFaqs } from "../../lib/faq-store";
import { getCustomerLogos } from "../../lib/customer-logos";
import JsonLd from "../JsonLd";
import { localizedSolutions, solutionPath } from "../../lib/solution-content";
import { getPublicSolutions } from "../../lib/solution-store";
import { PENDING_MESSAGING_CHANNELS, STORE_INTEGRATION_SUMMARY, isHiddenChannel } from "../../lib/product-availability";
import { CHANNEL_CATALOG } from "../../lib/channel-catalog";
// Hero fact: every channel a plan can include, minus those still "coming soon".
const channelCount = CHANNEL_CATALOG.filter((channel) => !isHiddenChannel(channel.key)).length - PENDING_MESSAGING_CHANNELS.length;

const baseMetadata: Metadata = {
  title: { absolute: "Linkly | One inbox for WhatsApp, Instagram and every channel — Saudi customer service platform" },
  description: "A Saudi platform that brings WhatsApp, Instagram, Facebook, Telegram and email conversations together, helping support and sales teams route and follow up from one place.",
  alternates: { canonical: "/en", languages: { "ar-SA": "/", en: "/en", "x-default": "/" } },
  openGraph: { title: "Linkly | Every customer conversation in one place", description: "A shared inbox, conversation routing, automation and reports for your team.", locale: "en_US", alternateLocale: "ar_SA", url: "/en", type: "website", images: [{ url: "/opengraph-image?v=3", width: 1200, height: 630, alt: "Linkly" }] }
};

export async function generateMetadata(): Promise<Metadata> {
  return applyPageSeo("/en", baseMetadata);
}

// See app/page.tsx - same live-database lowest price; must be
// force-dynamic, not ISR, or the build-time prerender attempt fails against
// the Docker build's placeholder DATABASE_URL.
export const dynamic = "force-dynamic";

const features = [
  ["Shared inbox", "Save time instead of switching apps; every message and customer history lives in one place."],
  ["Conversation routing", "No message goes unanswered; every conversation has a clear owner from the first moment."],
  ["Statuses and tags", "Know instantly what needs follow-up today instead of reviewing every conversation by hand."],
  ["Team collaboration", "Your team works without duplicate replies or conflicts, because everyone sees the same context."],
  ["Replies and automation", "Your team replies faster without retyping the same answer, and complex cases route automatically."],
  ["Operational reports", "See where delays and opportunities are with real numbers, not guesswork."]
] as const;
const productSteps = [["01", "The full conversation is right there", "Messages, channel, tags and status without switching screens."], ["02", "The owner is always known", "Assign the conversation to an employee or team and track the work."], ["03", "The next step is clear", "Move it into sales follow-up, support, or escalation."]] as const;
const channelDescriptions = {
  whatsapp: "Customer conversations, templates and attachments via the Cloud API.",
  instagram: "Receive messages, keep customer context, and reply from the same space.",
  facebook: "Receive your Facebook page messages and reply from the same inbox.",
  telegram: "Connect the bot, receive messages, and route them securely.",
  email: "Connect Gmail to send and receive.",
  tiktok: "Coming soon: TikTok messaging is waiting for TikTok's approval of its messaging API. Conversion events for TikTok ads are available on the Large Enterprises plan."
};
function Check() { return <span className={s.check} aria-hidden="true">✓</span>; }
export default async function EnglishHomePage() {
  const [allFaqs, dbPlans, logos] = await Promise.all([getFaqs("en"), getActivePlansForLanding(), getCustomerLogos()]);
  // The first questions only; the FAQ page has them all.
  const faqs = allFaqs.slice(0, 6);
  const prices = dbPlans.filter((plan) => !planFeatures[plan.name]?.custom).map((plan) => plan.monthlyPrice).filter((price) => price > 0);
  const lowPrice = prices.length ? String(Math.min(...prices)) : "199";
  const highPrice = prices.length ? String(Math.max(...prices)) : "1599";
  const jsonLd = { "@context": "https://schema.org", "@graph": [
    { "@type": "Organization", name: "Linkly", alternateName: ["Linkly Saudi", "Linkly السعودية", "لنكلي"], url: "https://linklysa.io", logo: "https://linklysa.io/assets/linkly-logo.png", description: "Linkly is a Saudi customer communication and customer support platform that helps businesses manage WhatsApp conversations, shared team inboxes, customer support, tickets, live chat, automation, and digital customer communication from one centralized platform.", areaServed: "SA" },
    { "@type": "WebSite", name: "Linkly", url: "https://linklysa.io", inLanguage: ["ar-SA", "en"] },
    { "@type": "SoftwareApplication", name: "Linkly", applicationCategory: "BusinessApplication", operatingSystem: "Web", offers: { "@type": "AggregateOffer", lowPrice, highPrice, priceCurrency: "SAR" } },
    { "@type": "FAQPage", mainEntity: faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) }
  ] };
  return <div className={s.page} dir="ltr" lang="en">
  <JsonLd data={jsonLd} />
  <HtmlLangSync lang="en" dir="ltr" />
  <MobileCtaVisibility />
  <LandingNav lang="en" skipTo="main-content" />
  <main id="main-content" tabIndex={-1}>
    <section className={`${s.lead} ${s.leadNetwork}`}><ThreadHero lang="en"/><div className={s.leadScene}><HeroScene lang="en"/></div><div className={s.leadCopy}><h1><T l="en">Reply faster to customers on WhatsApp and Instagram </T><T l="en">and never lose a conversation</T></h1><p><T l="en">Linkly brings your WhatsApp, Instagram, Facebook, Telegram and email conversations into one place, so your team replies, routes and follows up without losing a customer.</T></p></div><div className={s.leadAct}><div className={s.actions}><Link className={s.primaryLarge} href="/signup" data-primary-cta="true"><T l="en">Start your free trial</T></Link><Link className={s.meetingCta} href="/en/meeting"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>Book a meeting</Link><WhatsAppCta pageId="home-en" linkId="hero-whatsapp" message="Hi, I'd like to learn more about Linkly" className={s.whatsappCta}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.08-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Zm-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26C2.16 6.44 6.6 2 12.05 2c2.64 0 5.12 1.03 6.99 2.9a9.83 9.83 0 0 1 2.89 6.99c0 5.45-4.44 9.89-9.88 9.89ZM20.46 3.49A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89a11.82 11.82 0 0 0-3.48-8.42Z"/></svg>Chat on WhatsApp</WhatsAppCta></div><ul className={s.micro} role="list"><li><Check /> 3 days free</li><li><Check /> No card required</li><li><Check /> {channelCount} channels in one inbox, by plan</li><li><Check /> Plans from {lowPrice} SAR a month before VAT</li></ul></div></section>
    {logos.length ? <section className={cl.section} id="customers"><h2><T l="en">Our customers</T></h2><CustomerLogos logos={logos}/></section> : null}
    <section className={`${s.section} ${s.product}`} id="product"><Intro title="One interface showing exactly what your team needs right now" copy="From the first message to close, the conversation, customer, owner and next step all stay in the same context."/><ProductStory lang="en" steps={productSteps} /></section>
    <section className={s.section} id="why"><Intro title="Why do teams move to Linkly?" copy="The same customers and the same team, with the work in order."/><BeforeAfter before={{ title: "Before: every channel on its own", items: ["Messages spread across phones and apps", "Nobody knows who replied and who did not", "Customers repeat themselves to every employee", "You learn about late replies only from complaints"] }} after={{ title: "After: everything in Linkly", items: ["Every channel in one shared inbox", "Every conversation has a clear owner", "The customer's history in front of whoever takes over", "Reports that show response speed and delays"] }}/></section>
    <section className={`${s.section} ${s.channels}`}><Intro title="Every channel on its own terms. One place to manage them." copy="Turn on the channels your business needs, and let the team work from a single inbox."/><ChannelHub lang="en" descriptions={channelDescriptions} /><div className={s.integrationsNote}><p><b>Store integrations:</b> {STORE_INTEGRATION_SUMMARY.en}</p><p><b>More channels by plan:</b> Meta and Snapchat lead forms, Google Business Profile reviews and X messages. <Link href="/en/pricing#compare">Details in the plan comparison</Link></p></div></section>
    <section className={s.section} id="guides"><Intro title="Choose your channel and review connection requirements before starting the trial."/><div className={s.featureGrid}>{localizedSolutions(await getPublicSolutions(), "en").map((item) => <article key={item.slug}><h3><Link href={solutionPath(item.slug, "en")}>{item.content.title}</Link></h3><p>{item.content.description}</p></article>)}</div></section>
    <section className={`${s.section} ${s.features}`} id="features"><Intro title="Everything your team needs to manage conversations clearly" copy="Practical tools built around the daily workflow, not a long list of theoretical features."/><div className={s.featureGrid}>{features.map(([title, copy]) => <article key={title}><h3>{title}</h3><p>{copy}</p></article>)}</div><MoreLink href="/en/features">See all features</MoreLink><div className={s.inlineCta}><p><b>Ready to bring your team's conversations together?</b><span>Start with a free account, then set up your channels step by step.</span></p><Link className={s.primary} href="/signup" data-primary-cta="true">Start your free trial</Link></div></section>
    <section className={`${s.section} ${c.howSection}`} id="how"><Intro title="Get started in four steps" copy="A clear path from creating your account to your team's first managed conversation."/><StepRow steps={START_STEPS.en.map(([, title, text]) => [title, text] as const)}/><MoreLink center href="/en/how-it-works">How it works in detail</MoreLink></section>
    <section className={`${s.section} ${s.useCases}`}><Intro title="From the first inquiry to a served customer" /><div>{[["↗", "Sales", "A customer comes in from WhatsApp or Instagram, gets assigned to a sales rep, and their next step is saved.", "Lead → Assign → Follow up"], ["◎", "Customer service", "An inquiry or complaint lands in the inbox and moves to the right team with full context.", "Message → Team → Resolve"], ["⌁", "Operations & follow-up", "Rules, quick replies and business hours cut delays and keep the experience consistent.", "Rule → Action → Measure"]].map((x) => <article key={x[1]}><h3>{x[1]}</h3><p>{x[2]}</p><small dir="ltr">{x[3]}</small></article>)}</div></section>
    <section className={`${s.section} ${s.security}`}><Intro title="Your customers' data deserves business-grade protection" copy="Protection is a core part of the product, from signing in to connecting your channels."/><div>{[["01", "Encrypted connection secrets", "Channel and integration tokens and keys are stored encrypted and never shown in full in the interface."], ["02", "Role-based permissions", "Decide what each employee can see and do based on their role in the team."], ["03", "Message source verification", "We check the signature of incoming requests from connected platforms before accepting them."], ["04", "Secure passwords and sessions", "Passwords are stored as a one-way hash (scrypt), never as text; sessions are time-limited, with optional two-step verification."]].map((x) => <article key={x[0]}><div><h3>{x[1]}</h3><p>{x[2]}</p></div></article>)}</div></section>
    <section className={`${s.section} ${s.pricing}`} id="pricing"><Intro title="A clear plan for every stage of your team's growth" copy="Start with the free trial first, then choose the capacity and tools that fit how you work."/><div className={`${s.featureGrid} ${p.three}`}>{[[`From ${lowPrice} SAR per month`, "Before VAT; the price depends on the plan."], ["3 days free", "Try Linkly before you pay, with no card."], ["Monthly or yearly", "Pick the billing that suits your business."]].map(([title, text]) => <article key={title}><h3>{title}</h3><p>{text}</p></article>)}</div><p className={`${p.more} ${p.center}`}><Link className={p.button} href="/en/pricing">See plans and pricing</Link></p><ExtrasPrices lang="en"/></section>
    <section className={`${s.section} ${s.faq}`} id="faq"><Intro title="Clear answers before you start" /><div>{faqs.map(([q, a], i) => <details key={q} open={i < 2}><summary>{q}<span>+</span></summary><p>{a}</p></details>)}<MoreLink href="/en/faq">All frequently asked questions</MoreLink></div></section>
    <section className={`${s.finalCta}`}><div><h2><T l="en">Let your team focus on the customer, not on switching between apps.</T></h2><p><T l="en">Try Linkly free for 3 days.</T></p></div><div><Link href="/signup" data-primary-cta="true"><T l="en">Start your free trial</T></Link><small><T l="en">No card required</T></small></div></section>
  </main>
  <footer className={s.footer}><div><section><Link className={s.brand} href="/en"><Image src={logo} alt="" width={56} height={31} /><span>Linkly</span></Link><p>Linkly is a Saudi platform that brings your customer conversations from WhatsApp, Instagram, email, Telegram and more into one shared inbox, routes them to your team, escalates overdue conversations automatically, replies on your behalf, and manages your campaigns, products, branches and reports in one place.</p><GooglePlayBadge lang="en"/></section><nav><b>Product</b><Link href="/en/features">Features</Link><Link href="/en/how-it-works">How it works</Link><Link href="/en/app">Android app</Link><Link href="/en/pricing">Pricing</Link><Link href="/en/faq">FAQ</Link><Link href="/en/blog">Blog</Link></nav><nav><b>Company</b><Link href="/en/privacy">Privacy</Link><Link href="/en/terms">Terms of use</Link><Link href="/en/data-deletion">Data deletion</Link><Link href="/en/contact">Contact us</Link><Link href="/en/meeting">Book a meeting</Link></nav></div><small>All rights reserved to Al-Jumhoor Custom Advertising Company.　 Linkly © 2026</small></footer>
  <Link className={s.mobileCta} href="/signup">Start your free trial</Link>
</div>; }

async function Intro({ title, copy }: { title: string; copy?: string }) { return <div className={s.intro}><h2>{await landingText("en", title)}</h2>{copy ? <p>{await landingText("en", copy)}</p> : null}</div>; }
