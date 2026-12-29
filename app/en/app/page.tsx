import { appMetadata } from "../../ProductPages";
import AppPage from "../../AppPage";
import { applyPageSeo } from "../../../lib/page-seo";

// The search settings and the guides come from the database, so this is read on each request, never at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return applyPageSeo("/en/app", appMetadata("en"));
}

export default function Page() {
  return <AppPage lang="en" />;
}
