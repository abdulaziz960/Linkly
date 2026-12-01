import { getActivePlans } from "../../../../lib/plans";
import { clearPricingDisplayCache, getPricingDisplay } from "../../../../lib/pricing-display-store";
import AdminPageHeader from "../../AdminPageHeader";
import { LinkButton } from "../../ds/primitives";
import { guardPage } from "../../guard";
import DisplayView from "./DisplayView";

export default async function AdminPricingDisplayPage() {
  const denied = await guardPage("billing");
  if (denied) return denied;
  // The editor starts from what is saved now, not from this server's short-lived copy.
  clearPricingDisplayCache();
  const [plans, display] = await Promise.all([getActivePlans(), getPricingDisplay()]);

  return (
    <>
      <AdminPageHeader
        eyebrow={["الباقات", "Plans"]}
        title={["ما يظهر في صفحة الأسعار", "What the pricing page shows"]}
        description={["أسماء الباقات ووصفها، والأنشطة، ومزايا كل باقة لكل نشاط.", "Plan names and descriptions, business activities, and each plan's features per activity."]}
        actions={<LinkButton href="/linkly-admin007/plans" variant="outline">الأسعار والحدود</LinkButton>}
      />
      <DisplayView plans={plans} initial={display} />
    </>
  );
}

export const metadata = { title: "عرض الأسعار" };
