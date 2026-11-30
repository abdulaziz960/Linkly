import { randomUUID } from "crypto";
import type { Metadata } from "next";
import { prisma } from "./prisma";
import { normalizeSlug } from "./blog-store";
import { parseSections } from "./solution-store";

/**
 * Free-standing pages (/p/<slug>, English at /en/p/<slug>) the content team creates from the admin panel: a landing page, an offer,
 * an announcement. The body is written like a solution guide ("## " opens a section, "### " a sub-heading, links and pictures).
 * A new page is a draft until it is published. Search settings (title, description, noindex, share picture...) are the ones of
 * "Page SEO" (lib/page-seo.ts), which lists these pages too.
 */

export const PAGE_LIMITS = { title: 200, description: 400, body: 20000, pages: 200 };
const SITE = "https://linklysa.io";
const SHARE_IMAGE = "/opengraph-image?v=3";

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS custom_pages (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL,
      published INTEGER NOT NULL DEFAULT 0,
      title_ar TEXT NOT NULL DEFAULT '',
      description_ar TEXT NOT NULL DEFAULT '',
      body_ar TEXT NOT NULL DEFAULT '',
      title_en TEXT NOT NULL DEFAULT '',
      description_en TEXT NOT NULL DEFAULT '',
      body_en TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    await prisma.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS custom_pages_slug_key ON custom_pages(slug)`);
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export type CustomPage = {
  id: string; slug: string; published: boolean;
  titleAr: string; descriptionAr: string; bodyAr: string;
  titleEn: string; descriptionEn: string; bodyEn: string;
  updatedAt: string;
};
type Row = { id: string; slug: string; published: number; title_ar: string; description_ar: string; body_ar: string; title_en: string; description_en: string; body_en: string; updated_at: string };

const toPage = (row: Row): CustomPage => ({
  id: row.id, slug: row.slug, published: Number(row.published) === 1,
  titleAr: row.title_ar, descriptionAr: row.description_ar, bodyAr: row.body_ar,
  titleEn: row.title_en, descriptionEn: row.description_en, bodyEn: row.body_en,
  updatedAt: row.updated_at
});

export const customPagePath = (slug: string, lang: "ar" | "en") => `${lang === "en" ? "/en" : ""}/p/${slug}`;
export const hasLanguage = (page: CustomPage, lang: "ar" | "en") => (lang === "ar" ? true : Boolean(page.titleEn.trim() && page.bodyEn.trim()));

const CACHE_MS = 30_000;
let cache: { at: number; pages: CustomPage[] } | null = null;
export function clearCustomPageCache() { cache = null; }

export async function listAdminPages(): Promise<CustomPage[]> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Row[]>`SELECT id, slug, published, title_ar, description_ar, body_ar, title_en, description_en, body_en, updated_at FROM custom_pages ORDER BY updated_at DESC LIMIT 500`;
  return rows.map(toPage);
}

/** Every page, drafts included, cached shortly. Never throws: without the table there are simply no pages. */
async function cachedPages(): Promise<CustomPage[]> {
  try {
    if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), pages: await listAdminPages() };
    return cache.pages;
  } catch (error) {
    console.error("Custom pages read failed", error);
    return [];
  }
}

export async function getPublicPages(): Promise<CustomPage[]> {
  return (await cachedPages()).filter((page) => page.published);
}

/**
 * One page by its address, a draft too: the caller decides who may see a draft. Read afresh, so a page saved a moment ago
 * opens at once (the admin's save runs in another part of the server, which cannot empty this part's cache).
 */
export async function getCustomPage(slug: string): Promise<CustomPage | null> {
  try {
    await ensureTable();
    const rows = await prisma.$queryRaw<Row[]>`SELECT id, slug, published, title_ar, description_ar, body_ar, title_en, description_en, body_en, updated_at FROM custom_pages WHERE slug = ${slug} LIMIT 1`;
    return rows[0] ? toPage(rows[0]) : null;
  } catch (error) {
    console.error("Custom page read failed", error);
    return null;
  }
}

export type CustomPageInput = { slug?: unknown; published?: unknown; titleAr?: unknown; descriptionAr?: unknown; bodyAr?: unknown; titleEn?: unknown; descriptionEn?: unknown; bodyEn?: unknown };
export type CleanCustomPage = Omit<CustomPage, "id" | "updatedAt">;

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function cleanCustomPageInput(input: CustomPageInput): { ok: true; data: CleanCustomPage } | { ok: false; error: string } {
  const data: CleanCustomPage = {
    slug: normalizeSlug(typeof input.slug === "string" ? input.slug : ""),
    published: Boolean(input.published),
    titleAr: text(input.titleAr, PAGE_LIMITS.title),
    descriptionAr: text(input.descriptionAr, PAGE_LIMITS.description),
    bodyAr: text(input.bodyAr, PAGE_LIMITS.body),
    titleEn: text(input.titleEn, PAGE_LIMITS.title),
    descriptionEn: text(input.descriptionEn, PAGE_LIMITS.description),
    bodyEn: text(input.bodyEn, PAGE_LIMITS.body)
  };
  if (!data.slug) return { ok: false, error: "رابط الصفحة مطلوب: حروف إنجليزية وأرقام وشرطات فقط" };
  if (!data.titleAr || !data.descriptionAr) return { ok: false, error: "العنوان والوصف بالعربية مطلوبان" };
  if (!parseSections(data.bodyAr).length) return { ok: false, error: "اكتب محتوى الصفحة بالعربية" };
  const anyEn = data.titleEn || data.descriptionEn || data.bodyEn;
  if (anyEn && (!data.titleEn || !data.descriptionEn || !parseSections(data.bodyEn).length)) return { ok: false, error: "أكمل عنوان ووصف ومحتوى النسخة الإنجليزية معًا أو اتركها كلها فارغة" };
  return { ok: true, data };
}

export type PageSaveResult = { ok: true; page: CustomPage } | { ok: false; error: string; status: number };
const TAKEN: PageSaveResult = { ok: false, error: "هذا الرابط مستخدم في صفحة أخرى", status: 409 };

async function findById(id: string) {
  return (await listAdminPages()).find((page) => page.id === id) ?? null;
}

export async function createCustomPage(data: CleanCustomPage): Promise<PageSaveResult> {
  const pages = await listAdminPages();
  if (pages.length >= PAGE_LIMITS.pages) return { ok: false, error: "وصلت للحد الأقصى من الصفحات", status: 400 };
  if (pages.some((page) => page.slug === data.slug)) return TAKEN;
  const id = `page-${randomUUID()}`;
  const now = new Date().toISOString();
  try {
    await prisma.$executeRaw`INSERT INTO custom_pages (id, slug, published, title_ar, description_ar, body_ar, title_en, description_en, body_en, created_at, updated_at)
      VALUES (${id}, ${data.slug}, ${data.published ? 1 : 0}, ${data.titleAr}, ${data.descriptionAr}, ${data.bodyAr}, ${data.titleEn}, ${data.descriptionEn}, ${data.bodyEn}, ${now}, ${now})`;
  } catch (error) {
    // Two people saving the same address at once: the unique index lets one in.
    console.error("Custom page create failed", error);
    return TAKEN;
  }
  clearCustomPageCache();
  return { ok: true, page: (await findById(id))! };
}

/** A page's search settings are kept by its address: they follow it when the address changes and go with it when it is deleted. */
async function moveSeoSettings(from: string, to: string | null) {
  for (const lang of ["ar", "en"] as const) {
    const source = customPagePath(from, lang);
    if (to) {
      await prisma.pageSeo.deleteMany({ where: { path: customPagePath(to, lang) } });
      const row = await prisma.pageSeo.findUnique({ where: { path: source } });
      // A canonical written for the old address would point away from the page.
      if (row) await prisma.pageSeo.update({ where: { path: source }, data: { path: customPagePath(to, lang), canonicalUrl: row.canonicalUrl === `${SITE}${source}` ? "" : row.canonicalUrl } });
    } else {
      await prisma.pageSeo.deleteMany({ where: { path: source } });
    }
  }
}

export async function updateCustomPage(id: string, data: CleanCustomPage): Promise<PageSaveResult> {
  const current = await findById(id);
  if (!current) return { ok: false, error: "الصفحة غير موجودة", status: 404 };
  if ((await listAdminPages()).some((page) => page.slug === data.slug && page.id !== id)) return TAKEN;
  await prisma.$executeRaw`UPDATE custom_pages SET slug = ${data.slug}, published = ${data.published ? 1 : 0}, title_ar = ${data.titleAr}, description_ar = ${data.descriptionAr}, body_ar = ${data.bodyAr}, title_en = ${data.titleEn}, description_en = ${data.descriptionEn}, body_en = ${data.bodyEn}, updated_at = ${new Date().toISOString()} WHERE id = ${id}`;
  if (current.slug !== data.slug) await moveSeoSettings(current.slug, data.slug);
  clearCustomPageCache();
  return { ok: true, page: (await findById(id))! };
}

export async function deleteCustomPage(id: string): Promise<boolean> {
  const current = await findById(id);
  if (!current) return false;
  await prisma.$executeRaw`DELETE FROM custom_pages WHERE id = ${id}`;
  await moveSeoSettings(current.slug, null);
  clearCustomPageCache();
  return true;
}

/** The page's own title and description, before anything "Page SEO" overrides. A draft is never indexed. */
export function customPageMetadata(page: CustomPage, lang: "ar" | "en"): Metadata {
  const en = lang === "en";
  const title = `${en ? page.titleEn : page.titleAr} | Linkly`;
  const description = en ? page.descriptionEn : page.descriptionAr;
  const path = customPagePath(page.slug, lang);
  return {
    title: { absolute: title }, description,
    alternates: { canonical: path, ...(hasLanguage(page, "en") ? { languages: { "ar-SA": customPagePath(page.slug, "ar"), en: customPagePath(page.slug, "en"), "x-default": customPagePath(page.slug, "ar") } } : {}) },
    openGraph: { title, description, url: path, type: "website", locale: en ? "en_US" : "ar_SA", images: [SHARE_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [SHARE_IMAGE] },
    ...(page.published ? {} : { robots: { index: false, follow: false } })
  };
}
