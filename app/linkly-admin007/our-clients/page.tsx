import { listCustomerLogos } from "../../../lib/customer-logos";
import AdminPageHeader from "../AdminPageHeader";
import OurClientsView from "./OurClientsView";
import { guardPage } from "../guard";

export const dynamic = "force-dynamic";

export default async function AdminOurClientsPage() {
  const denied = await guardPage("content");
  if (denied) return denied;

  return (
    <>
      <AdminPageHeader
        eyebrow={["عملاؤنا", "Our customers"]}
        title={["شعارات عملائنا", "Our customers' logos"]}
        description={["أضف شعارات عملائك ورتّبها؛ تظهر في قسم «عملاؤنا» بالصفحة الرئيسية، بالعربية والإنجليزية.", "Add and order your customers' logos; they appear in the \"Our customers\" section of the home page, in Arabic and English."]}
      />
      <OurClientsView initialItems={await listCustomerLogos()} />
    </>
  );
}

export const metadata = { title: "عملاؤنا" };
