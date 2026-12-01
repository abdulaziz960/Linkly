"use client";

import WaLinks from "../components/WaLinks";
import { PageHero } from "../components/PageHero";
import { useLanguage } from "../i18n";

/** The ad links on a page of their own, for a workspace without the leads page (which has them as a tab). */
export default function AdLinksView() {
  const { t } = useLanguage();
  return (
    <section className="page-stack settings-page">
      <PageHero
        eyebrow={t("التسويق", "MARKETING")}
        title={t("روابط الإعلانات", "Ad links")}
        description={t("رابط واتساب لكل إعلان أو مكان تنشر فيه، لتعرف من أين جاءك العميل.", "A WhatsApp link for each ad or place you share it, so you know where each customer came from.")}
      />
      <WaLinks t={t} />
    </section>
  );
}
