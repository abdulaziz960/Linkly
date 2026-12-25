import { HowItWorksPage, howMetadata } from "../ProductPages";
import { applyPageSeo } from "../../lib/page-seo";

// The search settings and the guides come from the database, so this is read on each request, never at build time.
export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return applyPageSeo("/how-it-works", howMetadata("ar"));
}

export default function Page() {
  return <HowItWorksPage lang="ar" />;
}
