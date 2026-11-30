import { listAdminPages } from "../../../lib/custom-page-store";
import { siteLinkSuggestions } from "../../../lib/blog-links";
import AdminPageHeader from "../AdminPageHeader";
import PagesAdminView from "./PagesAdminView";
import { guardPage } from "../guard";

export const dynamic = "force-dynamic";

export default async function AdminCustomPagesPage() {
  const denied = await guardPage("content");
  if (denied) return denied;
  const pages = await listAdminPages();

  return (
    <>
      <AdminPageHeader
        eyebrow={["المحتوى", "Content"]}
        title={["الصفحات", "Pages"]}
        description={["أنشئ صفحة مستقلة (عرض، صفحة هبوط، إعلان) برابطها الخاص. تبدأ مسودة، وعند نشرها تظهر للزوار وفي خريطة الموقع. إعدادات البحث لكل صفحة من «SEO الصفحات».", "Create a standalone page (an offer, a landing page, an announcement) with its own link. It starts as a draft; once published, visitors and the sitemap get it. Its search settings are in \"Page SEO\"."]}
      />
      <PagesAdminView initialPages={pages} siteLinks={{ ar: await siteLinkSuggestions("ar"), en: await siteLinkSuggestions("en") }} />
    </>
  );
}

export const metadata = { title: "الصفحات" };
