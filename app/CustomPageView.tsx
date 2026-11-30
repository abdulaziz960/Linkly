import Link from "next/link";
import ContentShell from "./ContentShell";
import JsonLd from "./JsonLd";
import { Breadcrumbs } from "./content-links";
import { Paragraph } from "./SolutionView";
import { customPagePath, hasLanguage, type CustomPage } from "../lib/custom-page-store";
import { parseSections } from "../lib/solution-store";

export default function CustomPageView({ page, lang }: { page: CustomPage; lang: "ar" | "en" }) {
  const en = lang === "en";
  const title = en ? page.titleEn : page.titleAr;
  const description = en ? page.descriptionEn : page.descriptionAr;
  return <ContentShell lang={lang}>
    {page.published ? null : <p className="page-draft" role="status">{en ? "Draft — visitors cannot see this page yet." : "مسودة — لا يراها الزوار بعد."}</p>}
    <Breadcrumbs lang={lang} items={[{ name: en ? "Home" : "الرئيسية", path: en ? "/en" : "/" }, { name: title }]} />
    <JsonLd data={{ "@context": "https://schema.org", "@type": "WebPage", name: title, description, inLanguage: en ? "en" : "ar-SA", url: `https://linklysa.io${customPagePath(page.slug, lang)}` }} />
    <h1>{title}</h1>
    <p>{description}</p>
    {hasLanguage(page, en ? "ar" : "en") ? <Link href={customPagePath(page.slug, en ? "ar" : "en")} hrefLang={en ? "ar" : "en"}>{en ? "العربية" : "English"}</Link> : null}
    {parseSections(en ? page.bodyEn : page.bodyAr).map((section, index) => <section key={`${index}-${section.title}`}>
      {section.title ? <h2>{section.title}</h2> : null}
      {section.paragraphs.map((paragraph, at) => <Paragraph key={at} text={paragraph} />)}
    </section>)}
  </ContentShell>;
}
