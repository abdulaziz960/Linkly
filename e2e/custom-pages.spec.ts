import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { skipPwaInstallPopup } from "./support";

test("the content team writes a page, previews the draft, publishes it, and removes it", async ({ page, browser }) => {
  test.setTimeout(180000);
  const shots = process.env.PAGES_SHOTS_DIR;
  if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
  await page.setViewportSize({ width: 1360, height: 900 });
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);
  const visitor = await (await browser.newContext()).newPage();

  await page.goto("/linkly-admin007/pages");
  await page.getByRole("button", { name: "صفحة جديدة" }).first().click();
  const dialog = page.getByRole("dialog", { name: "صفحة جديدة" });
  await dialog.getByLabel(/رابط الصفحة/).fill("ramadan-offer");
  await dialog.getByLabel(/العنوان \(عربي\)/).fill("عرض رمضان لفرق خدمة العملاء");
  await dialog.getByLabel(/وصف مختصر/).fill("تفاصيل العرض وكيف تستفيد منه فرق المبيعات وخدمة العملاء.");
  await dialog.locator("#page-body-ar").fill("## ماذا يشمل العرض\nصندوق وارد موحد لكل قنوات عملائك.\n\n### لمن العرض\nللمتاجر والمطاعم والعيادات.\n\n## كيف تبدأ\nراجع [الأسعار](/pricing) ثم أنشئ حسابك.");
  await shot("2-editor");
  await dialog.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("/p/ramadan-offer")).toBeVisible();
  await expect(page.getByText("مسودة", { exact: true })).toBeVisible();
  await shot("1-list");

  // A draft: the team previews it, visitors get nothing.
  expect((await visitor.goto("/p/ramadan-offer"))!.status()).toBe(404);
  await page.goto("/p/ramadan-offer");
  await expect(page.getByRole("status")).toContainText("مسودة");
  await expect(page.locator("h1")).toHaveText("عرض رمضان لفرق خدمة العملاء");

  await page.goto("/linkly-admin007/pages");
  await page.getByRole("button", { name: "تعديل" }).click();
  await page.getByRole("dialog", { name: "تعديل صفحة" }).getByRole("button", { name: "نشر", exact: true }).click();
  await expect(page.getByText("منشورة", { exact: true })).toBeVisible();

  await expect(async () => {
    expect((await visitor.goto("/p/ramadan-offer"))!.status()).toBe(200);
  }).toPass({ timeout: 60000, intervals: [2000] });
  await expect(visitor.locator("h1")).toHaveCount(1);
  await expect(visitor.locator("h2", { hasText: "كيف تبدأ" })).toBeVisible();
  await expect(visitor.locator("section a[href='/pricing']")).toHaveText("الأسعار");
  await expect(visitor.locator('link[rel="canonical"]')).toHaveAttribute("href", "https://linklysa.io/p/ramadan-offer");
  await expect(visitor.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(async () => {
    expect(await (await visitor.request.get("/sitemap.xml")).text()).toContain("https://linklysa.io/p/ramadan-offer");
  }).toPass({ timeout: 60000, intervals: [2000] });
  expect((await visitor.goto("/en/p/ramadan-offer"))!.status()).toBe(404);
  if (shots) {
    await visitor.setViewportSize({ width: 1360, height: 900 });
    await visitor.goto("/p/ramadan-offer");
    const consent = visitor.getByRole("dialog", { name: "إشعار الكوكيز" });
    if (await consent.isVisible()) await consent.getByRole("button", { name: "رفض", exact: true }).click();
    await visitor.screenshot({ path: join(shots, "3-public.png"), fullPage: true });
    await visitor.setViewportSize({ width: 390, height: 844 });
    expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await visitor.screenshot({ path: join(shots, "4-public-phone.png") });
  }

  await page.goto("/linkly-admin007/page-seo");
  await expect(page.getByText("صفحة: عرض رمضان لفرق خدمة العملاء (عربي)")).toBeVisible();

  await page.goto("/linkly-admin007/pages");
  await page.getByRole("button", { name: "المزيد للصفحة عرض رمضان لفرق خدمة العملاء" }).click();
  await page.getByRole("menuitem", { name: "حذف" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "حذف", exact: true }).click();
  await expect(page.getByText("لا توجد صفحات بعد")).toBeVisible();
  await visitor.context().close();
});
