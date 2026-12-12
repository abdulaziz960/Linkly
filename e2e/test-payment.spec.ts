import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("an admin marks a completed payment as a test one and the totals drop it", async ({ page }) => {
  test.setTimeout(150000);
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);
  const shots = process.env.QUOTE_SHOTS_DIR;

  const created = await page.request.post("/api/admin/clients", {
    data: { company: "متجر تجريبي للدفع", owner: "تجربة", ownerEmail: "test-payment@example.com", plan: "باقة اختبار المتصفح", status: "نشط", renewal: "2099-01-10", amount: 199, billingCycle: "شهري" }
  });
  expect(created.ok()).toBeTruthy();
  const tenantId = (await created.json()).data?.subscription?.tenantId;
  const paid = await page.request.post(`/api/admin/clients/${tenantId}/manual-payment`, { data: { amount: 199, billingCycle: "شهري", method: "تحويل بنكي" }, headers: { origin: "http://localhost:3217" } });
  expect(paid.ok()).toBeTruthy();

  await page.goto(`/linkly-admin007/payments?client=${tenantId}`);
  const row = page.getByRole("row", { name: /متجر تجريبي للدفع/ });
  await expect(row).toContainText("مكتمل");
  await row.getByRole("button", { name: /تفاصيل دفعة/ }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: "اعتبارها دفعة تجريبية" })).toBeVisible();
  await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(shots, "test-payment-button.png") });
  await drawer.getByRole("button", { name: "اعتبارها دفعة تجريبية" }).click();
  await expect(row).toContainText("تجريبية");
  await expect(page.getByText("0 ناجحة من 1 عملية")).toBeVisible();
  await page.waitForTimeout(600);
  if (shots) await page.screenshot({ path: join(shots, "test-payment-after.png") });

  // And back again.
  await row.getByRole("button", { name: /تفاصيل دفعة/ }).click();
  await drawer.getByRole("button", { name: "إرجاعها دفعة حقيقية" }).click();
  await expect(page.getByText("1 ناجحة من 1 عملية")).toBeVisible();
});
