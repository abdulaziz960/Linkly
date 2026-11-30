import CustomPageView from "../../CustomPageView";
import { visiblePage } from "../../custom-page-route";
import { customPageMetadata, customPagePath } from "../../../lib/custom-page-store";
import { applyPageSeo } from "../../../lib/page-seo";

// Written from the admin panel, so read on each request, never at build time.
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props) {
  const page = await visiblePage((await params).slug, "ar");
  return applyPageSeo(customPagePath(page.slug, "ar"), customPageMetadata(page, "ar"));
}
export default async function Page({ params }: Props) {
  return <CustomPageView page={await visiblePage((await params).slug, "ar")} lang="ar" />;
}
