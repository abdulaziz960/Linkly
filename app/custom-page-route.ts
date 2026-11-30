import { notFound } from "next/navigation";
import { requirePlatformAdmin } from "../lib/admin-auth";
import { getCustomPage, hasLanguage, type CustomPage } from "../lib/custom-page-store";

/** The page a visitor may see at this address: a published one, or a draft for a signed-in member of the content team. */
export async function visiblePage(slug: string, lang: "ar" | "en"): Promise<CustomPage> {
  const page = await getCustomPage(slug);
  if (!page || !hasLanguage(page, lang)) notFound();
  if (!page.published && !(await requirePlatformAdmin("content"))) notFound();
  return page;
}
