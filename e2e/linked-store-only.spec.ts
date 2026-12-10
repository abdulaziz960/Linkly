import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("a workspace that linked a store sees only that platform", async ({ page }) => {
  test.setTimeout(120000);
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  const sallaCard = page.getByRole("button", { name: "إعدادات متجر سلة" });
  const zidCard = page.getByRole("button", { name: "إعدادات متجر زد" });
  await page.goto("/dashboard?view=integrations");
  await expect(sallaCard).toBeVisible();
  await expect(zidCard).toBeVisible();

  let linked = "salla";
  await page.route("**/api/store-integrations/*/connection", (route) => {
    const store = route.request().url().split("/").at(-2);
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: { connection: { status: store === linked ? "connected" : "disconnected" } } }) });
  });
  for (const [store, shown, hidden, title] of [["salla", sallaCard, zidCard, "تكامل سلة"], ["zid", zidCard, sallaCard, "تكامل زد"]] as const) {
    linked = store;
    await page.reload();
    await expect(shown).toBeVisible();
    await expect(hidden).toHaveCount(0);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    const shots = process.env.QUOTE_SHOTS_DIR;
    if (shots) {
      await shown.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, `linked-store-${store}.png`) });
    }
  }
});
