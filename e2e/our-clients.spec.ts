import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { skipPwaInstallPopup } from "./support";

test("an admin adds a customer's logo, visitors see it on the home page, and deleting it removes the section", async ({ page }) => {
  test.setTimeout(180000);
  await skipPwaInstallPopup(page);
  await page.goto("/");
  await expect(page.locator("#customers")).toHaveCount(0);

  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);

  await page.goto("/linkly-admin007/our-clients");
  await page.getByRole("button", { name: "إضافة عميل" }).click();
  const dialog = page.getByRole("dialog", { name: "إضافة عميل" });
  await dialog.getByLabel("اسم العميل").fill("شركة الاختبار");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(dialog.getByRole("alert")).toContainText("ارفع شعار العميل");
  const buffer = await sharp({ create: { width: 240, height: 90, channels: 3, background: "#0f766e" } }).png().toBuffer();
  await dialog.locator('input[type="file"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer });
  await expect(dialog.getByRole("img", { name: "معاينة الشعار" })).toBeVisible();
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("img", { name: "شركة الاختبار" })).toBeVisible();

  for (const [path, heading] of [["/", "عملاؤنا"], ["/en", "Our customers"]]) {
    await expect(async () => {
      await page.goto(path);
      await expect(page.locator("#customers").getByRole("heading", { name: heading })).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 45000, intervals: [2000] });
    await expect(page.locator("#customers").getByRole("img", { name: "شركة الاختبار" })).toBeVisible();
  }

  await page.goto("/linkly-admin007/our-clients");
  await page.getByRole("button", { name: "المزيد لشعار شركة الاختبار" }).click();
  await page.getByRole("menuitem", { name: "حذف" }).click();
  await page.getByRole("button", { name: "حذف", exact: true }).click();
  await expect(page.getByText("لا توجد شعارات")).toBeVisible();
  await expect(async () => {
    await page.goto("/");
    await expect(page.locator("#customers")).toHaveCount(0, { timeout: 2000 });
  }).toPass({ timeout: 45000, intervals: [2000] });
});
