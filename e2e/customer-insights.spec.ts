import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const customer = (name: string, phone: string, segment: string, orders: number, average: number, favorite: string, daysSince: number, tier: string) => ({ name, phone, segment, orders, average, spent: orders * average, favorite, daysSince, tier, birthday: null });

test("customer insights: files, automatic messages and table codes", async ({ page }) => {
  test.setTimeout(120000);
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  const shots = process.env.QUOTE_SHOTS_DIR;

  // Against the real API: the settings are saved and come back.
  await page.goto("/dashboard?view=catalog");
  await page.getByRole("tab", { name: "ذكاء العملاء" }).click();
  await page.getByRole("tab", { name: "الرسائل التلقائية" }).click();
  await page.getByText("«اشتقنا لك» لمن قلّت طلباته أو توقف").click();
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: "ذكاء العملاء" }).click();
  await page.getByRole("tab", { name: "الرسائل التلقائية" }).click();
  await expect(page.getByRole("checkbox", { name: "«اشتقنا لك» لمن قلّت طلباته أو توقف" })).toBeChecked();

  // Sample customers, to see the screens filled.
  await page.route("**/api/catalog/insights", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const result = await response.json();
    Object.assign(result.data, {
      whatsapp: "966500000000",
      counts: { new: 8, active: 14, regular: 23, declining: 6, stopped: 11 },
      ratings: { count: 41, average: 4.6, low: 3 },
      winback: { sent: 30, returned: 9, revenue: 1240 },
      monthly: [{ month: "2026-10", newCustomers: 18, returning: 12 }, { month: "2026-11", newCustomers: 22, returning: 25 }, { month: "2026-12", newCustomers: 9, returning: 31 }],
      customers: [customer("سارة", "966500000111", "regular", 14, 38, "لاتيه", 2, "gold"), customer("فهد", "966500000222", "declining", 6, 52, "كيكة التمر", 24, "silver"), customer("نورة", "966500000333", "stopped", 4, 45, "قهوة اليوم", 61, "bronze"), customer("خالد", "966500000444", "new", 1, 27, "كرواسون", 1, "bronze")]
    });
    await route.fulfill({ response, json: result });
  });
  // Tall enough to show each section whole (the dashboard scrolls inside itself).
  await page.setViewportSize({ width: 1440, height: 2300 });
  await page.reload();
  await page.getByRole("tab", { name: "ذكاء العملاء" }).click();
  await expect(page.getByText("ملفات العملاء")).toBeVisible();
  if (shots) await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(shots, "insights-customers.png"), fullPage: true });
  await page.getByRole("tab", { name: "الرسائل التلقائية" }).click();
  if (shots) await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(shots, "insights-messages.png"), fullPage: true });
  await page.getByRole("tab", { name: "طلب من الطاولة" }).click();
  await page.getByRole("button", { name: "إنشاء الرموز" }).click();
  await expect(page.getByRole("img", { name: "طاولة 6" })).toBeVisible();
  if (shots) await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(shots, "insights-tables.png"), fullPage: true });
});
