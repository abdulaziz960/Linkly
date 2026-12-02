import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.STORAGE_SHOTS_DIR || "";

async function signIn(page: Page, email: string) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
}

test("the platform admin sets a package's storage and its client sees how much is used", async ({ page, browser }) => {
  test.setTimeout(180000);
  if (shots) mkdirSync(shots, { recursive: true });

  // With no size set, the client sees what is used, with no limit.
  const client = await browser.newPage();
  await signIn(client, "solo@browser.test");
  await client.goto("/dashboard");
  await client.getByRole("toolbar", { name: "إجراءات الحساب" }).getByRole("link", { name: "التخزين", exact: true }).click();
  await expect(client.getByRole("heading", { name: "التخزين", exact: true })).toBeVisible();
  await expect(client.getByRole("region", { name: "استخدام المساحة" })).toContainText("مستخدمة");
  await expect(client.getByRole("progressbar")).toHaveCount(0);
  if (shots) await client.screenshot({ path: `${shots}/client-dashboard-icon.png` }).catch(() => {});
  await client.goBack();
  if (shots) await client.screenshot({ path: `${shots}/client-dashboard-icon.png` });
  await client.goto("/billing/storage");

  await signIn(page, "admin@browser.test");
  await page.goto("/linkly-admin007/storage?refresh=1");
  await expect(page.getByRole("heading", { name: "مساحة التخزين", exact: true })).toBeVisible();
  // The Individuals package of the test data is not on sale, so the size is saved through the same route the form uses.
  await page.getByLabel("باقة اختبار المتصفح").fill("15");
  await page.getByLabel("سعر الجيجا الإضافية").fill("5");
  await page.getByRole("button", { name: "حفظ المساحات والسعر" }).click();
  await expect(page.getByText("حُفظت المساحات والسعر")).toBeVisible();
  const saved = await page.request.put("/api/admin/storage", { headers: { origin: new URL(page.url()).origin }, data: { capacities: { "باقة اختبار المتصفح": 15, "باقة الأفراد": 2 }, gbPrice: 5 } });
  expect(saved.ok()).toBeTruthy();
  await page.reload();
  const row = page.locator('[data-storage-row="browser-solo-tenant"]');
  await expect(row).toBeVisible();
  await expect(row).toContainText("من 2 جيجا");
  if (shots) {
    await page.screenshot({ path: `${shots}/admin-storage.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${shots}/admin-storage-mobile.png`, fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.getByLabel("بحث في العملاء").fill("لا يوجد أحد");
  await expect(page.getByText("لا عملاء بهذا البحث")).toBeVisible();

  await client.reload();
  await expect(client.getByRole("region", { name: "استخدام المساحة" })).toContainText("من 2 جيجا");
  await expect(client.getByRole("progressbar", { name: "المساحة المستخدمة" })).toBeVisible();
  // Extra storage is offered by the month: the share of the days left now, then with every renewal, with the tax this new client pays.
  await expect(client.getByRole("heading", { name: "زيادة المساحة" })).toBeVisible();
  await client.getByRole("button", { name: "20 جيجا" }).click();
  await expect(client.getByText("ثم مع كل تجديد شهري")).toBeVisible();
  await expect(client.getByText("+ 115 ")).toBeVisible();
  await expect(client.getByRole("button", { name: /ادفعوا .* الآن/ })).toBeEnabled();
  // The test server has no card gateway: paying says so instead of going anywhere.
  const refused = await client.request.post("/api/billing/storage", { headers: { origin: new URL(client.url()).origin }, data: { gb: 20 } });
  expect(refused.status()).toBe(503);
  if (shots) {
    await client.screenshot({ path: `${shots}/client-storage.png`, fullPage: true });
    await client.setViewportSize({ width: 1440, height: 900 });
    await client.goto("/dashboard");
    await expect(client.getByRole("toolbar", { name: "إجراءات الحساب" }).getByRole("link", { name: "التخزين", exact: true })).toContainText("%");
    await client.screenshot({ path: `${shots}/client-toolbar.png`, clip: { x: 0, y: 0, width: 1440, height: 220 } });
    await client.goto("/billing/storage");
    await client.setViewportSize({ width: 390, height: 844 });
    await client.screenshot({ path: `${shots}/client-storage-mobile.png`, fullPage: true });
    await client.goto("/dashboard");
    await client.screenshot({ path: `${shots}/client-dashboard-mobile.png` });
  }
  await client.setViewportSize({ width: 1440, height: 900 });
  await client.goto("/dashboard");
  await expect(client.getByRole("toolbar", { name: "إجراءات الحساب" }).getByRole("link", { name: "التخزين", exact: true })).toContainText("%");
  await client.close();
});
