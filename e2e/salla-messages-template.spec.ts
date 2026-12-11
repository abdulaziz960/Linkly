import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("Salla messages offer only one-variable templates and warn about another saved one", async ({ page }) => {
  test.setTimeout(120000);
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  const templates = [
    { name: "salla_notice", status: "معتمد", message: "أهلًا بك، عندك تحديث: {{1}} شكرًا لك." },
    { name: "salla_order_status", status: "معتمد", message: "أهلًا {{1}}، طلبك {{2}} حالته {{3}}، تابعه: {{4}} شكرًا." }
  ];
  let submitted: Record<string, unknown> = {};
  await page.route("**/api/templates", (route) => {
    if (route.request().method() === "POST") {
      submitted = route.request().postDataJSON();
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: templates }) });
  });
  await page.route("**/api/store-integrations/salla/settings", async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    result.data.settings.sallaMessages = { enabled: true, template: "salla_order_status" };
    await route.fulfill({ response, json: result });
  });

  await page.goto("/dashboard?view=integrations");
  await page.getByRole("button", { name: "إعدادات متجر سلة" }).click();
  await page.getByRole("tab", { name: "رسائل سلة" }).click();
  const dialog = page.getByRole("dialog");
  const warning = dialog.getByText("هذا القالب ليس بمتغير واحد");
  await expect(warning).toBeVisible();
  const shots = process.env.QUOTE_SHOTS_DIR;
  if (shots) await page.screenshot({ path: join(shots, "salla-messages-warning.png") });

  await expect(dialog.getByText("قالب جاهز لرسائل سلة")).toBeVisible();
  await warning.scrollIntoViewIfNeeded();
  if (shots) await page.screenshot({ path: join(shots, "salla-ready-template.png") });
  await dialog.getByRole("button", { name: "اعتماد", exact: true }).click();
  await expect(dialog.getByRole("button", { name: /salla_message \(قيد مراجعة Meta\)/ })).toBeVisible();
  expect(submitted).toMatchObject({ name: "salla_message", category: "UTILITY", language: "ar", bodyExamples: { "1": expect.any(String) } });
  await dialog.getByRole("button", { name: /salla_message/ }).click();
  await page.getByRole("option", { name: "salla_notice" }).click();
  await expect(warning).toHaveCount(0);
  await dialog.getByRole("button", { name: "salla_notice" }).click();
  await expect(page.getByRole("option", { name: "salla_order_status" })).toHaveCount(0);
});
