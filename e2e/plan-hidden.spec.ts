import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("on the cheapest package the pages outside it do not show; channels outside it stay locked", async ({ page }) => {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("solo@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  await page.goto("/dashboard?view=settings");
  const sidebar = page.locator(".dashboard-sidebar");
  await expect(page.locator(".channel-connect-card").filter({ hasText: "واتساب" })).toBeVisible();
  // Channels outside the package are still listed, locked, with the way to upgrade.
  await expect(page.locator(".channel-connect-card.plan-locked").filter({ hasText: "إنستغرام" }).getByRole("button", { name: "ترقية الباقة" })).toBeVisible();
  for (const section of ["الحملات", "التقارير والعمليات", "الأتمتة", "الكتالوج", "إعدادات مساعد"]) await expect(sidebar.getByRole("button", { name: new RegExp(section) })).toHaveCount(0);
  await expect(sidebar.locator(".plan-locked")).toHaveCount(0);
  await expect(sidebar).not.toContainText("🔒");

  await page.goto("/dashboard?view=bot");
  await expect(page.getByRole("tab", { name: "الأتمتة" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("🔒");

  // The Developers page is not in this package, so neither is its address or anything that needs it.
  await page.goto("/dashboard?view=developers");
  await expect(sidebar.getByRole("button", { name: /المطور/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "المطورون" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "ربط منصة خارجية" })).toHaveCount(0);

  await page.goto("/dashboard?view=reports");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("🔒");
});
