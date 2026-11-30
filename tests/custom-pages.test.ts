import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-custom-pages.db");

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  const { ensureSchema } = await import("../lib/database");
  await ensureSchema();
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

const input = (overrides: Record<string, unknown> = {}) => ({ slug: "Summer Offer", titleAr: "عرض الصيف", descriptionAr: "وصف العرض", bodyAr: "## التفاصيل\nنص الصفحة", ...overrides });

async function create(overrides: Record<string, unknown> = {}) {
  const { cleanCustomPageInput, createCustomPage } = await import("../lib/custom-page-store");
  const cleaned = cleanCustomPageInput(input(overrides));
  if (!cleaned.ok) throw new Error(cleaned.error);
  return createCustomPage(cleaned.data);
}

describe("custom pages", () => {
  it("needs an address, Arabic title, description and body, and a complete English version or none", async () => {
    const { cleanCustomPageInput } = await import("../lib/custom-page-store");
    expect(cleanCustomPageInput(input({ slug: "///" }))).toMatchObject({ ok: false });
    expect(cleanCustomPageInput(input({ titleAr: " " }))).toMatchObject({ ok: false });
    expect(cleanCustomPageInput(input({ bodyAr: "" }))).toMatchObject({ ok: false });
    expect(cleanCustomPageInput(input({ titleEn: "Offer" }))).toMatchObject({ ok: false });
    expect(cleanCustomPageInput(input())).toMatchObject({ ok: true, data: { slug: "summer-offer", published: false } });
  });

  it("keeps a draft out of the public list, the sitemap and search results until it is published", async () => {
    const store = await import("../lib/custom-page-store");
    const { default: sitemap } = await import("../app/sitemap");
    const created = await create();
    if (!created.ok) throw new Error(created.error);
    expect(await store.getPublicPages()).toEqual([]);
    expect((await sitemap()).map((entry) => entry.url)).not.toContain("https://linklysa.io/p/summer-offer");
    expect(store.customPageMetadata(created.page, "ar").robots).toEqual({ index: false, follow: false });

    expect(await create()).toMatchObject({ ok: false, status: 409 });

    const published = await store.updateCustomPage(created.page.id, { ...created.page, published: true });
    if (!published.ok) throw new Error(published.error);
    expect(store.customPageMetadata(published.page, "ar")).toMatchObject({ alternates: { canonical: "/p/summer-offer" } });
    expect(store.customPageMetadata(published.page, "ar").robots).toBeUndefined();
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain("https://linklysa.io/p/summer-offer");
    expect(urls).not.toContain("https://linklysa.io/en/p/summer-offer"); // no English version
  });

  it("offers the page to the search settings and the link picker, and a noindex setting follows a new address", async () => {
    const store = await import("../lib/custom-page-store");
    const { editablePages, listPageSeo, savePageSeo, cleanPageSeoInput } = await import("../lib/page-seo");
    const { siteLinkSuggestions } = await import("../lib/blog-links");
    const { default: sitemap } = await import("../app/sitemap");
    const [page] = await store.listAdminPages();
    expect((await editablePages()).map((item) => item.path)).toContain("/p/summer-offer");
    expect((await listPageSeo()).find((row) => row.path === "/p/summer-offer")).toMatchObject({ metaTitle: "عرض الصيف | Linkly", metaDescription: "وصف العرض" });
    expect(await siteLinkSuggestions("ar")).toContainEqual({ path: "/p/summer-offer", label: "عرض الصيف" });

    const cleaned = cleanPageSeoInput("/p/summer-offer", { noindex: true, metaTitle: "عنوان بحث" }, await editablePages());
    if (!cleaned.ok) throw new Error(cleaned.error);
    await savePageSeo(cleaned.data);
    expect((await sitemap()).map((entry) => entry.url)).not.toContain("https://linklysa.io/p/summer-offer");

    expect(await store.updateCustomPage(page.id, { ...page, slug: "winter-offer" })).toMatchObject({ ok: true });
    const rows = await listPageSeo();
    expect(rows.find((row) => row.path === "/p/winter-offer")).toMatchObject({ metaTitle: "عنوان بحث", noindex: true });
    expect(rows.some((row) => row.path === "/p/summer-offer")).toBe(false);
  });

  it("deletes a page together with its search settings", async () => {
    const store = await import("../lib/custom-page-store");
    const { prisma } = await import("../lib/prisma");
    const [page] = await store.listAdminPages();
    expect(await store.deleteCustomPage(page.id)).toBe(true);
    expect(await store.deleteCustomPage(page.id)).toBe(false);
    expect(await store.getCustomPage("winter-offer")).toBeNull();
    expect(await prisma.pageSeo.findMany({ where: { path: { startsWith: "/p/" } } })).toEqual([]);
  });

  it("is managed by the content permission only", async () => {
    const { permissionForPath, canAccessPath } = await import("../lib/admin-permissions");
    expect(permissionForPath("/linkly-admin007/pages")).toBe("content");
    expect(canAccessPath(["content"], "/linkly-admin007/pages")).toBe(true);
    expect(canAccessPath(["support"], "/linkly-admin007/pages")).toBe(false);
  });
});
