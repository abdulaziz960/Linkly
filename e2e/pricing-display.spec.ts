import { mkdirSync } from "fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.PRICING_SHOTS_DIR;
// The tests' own data has one package; a preview run may seed the real ones and name another.
const PLAN = process.env.PRICING_SHOTS_PLAN || "باقة اختبار المتصفح";
const shot = async (page: Page, name: string, fullPage = false) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, fullPage });
};

async function signInAdmin(page: Page) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).not.toHaveURL(/login/);
}

/** Presses a save button and waits until the server has kept it: leaving the page sooner would cancel the request. */
async function saved(page: Page, button: Locator) {
  const response = page.waitForResponse((item) => item.url().endsWith("/api/admin/plans/display") && item.request().method() === "PUT");
  await button.click();
  expect((await response).ok()).toBeTruthy();
}

test("the platform admin renames plans and activities and rewrites a card, and the visitor reads it", async ({ page, browser }) => {
  test.setTimeout(240000);
  await signInAdmin(page);
  await page.goto("/linkly-admin007/plans");
  await page.getByRole("link", { name: "الأسماء والمزايا والأنشطة" }).click();
  await expect(page.getByRole("heading", { name: "ما يظهر في صفحة الأسعار" })).toBeVisible();

  const plan = page.getByRole("form", { name: PLAN });
  await plan.getByLabel("الاسم الظاهر (عربي)").fill("الانطلاقة");
  await saved(page, plan.getByRole("button", { name: "حفظ" }));
  await expect(page.getByText("تم حفظ اسم الباقة ووصفها")).toBeVisible();

  const clinics = page.getByRole("group", { name: "العيادات", exact: true });
  await clinics.getByLabel("اسم العيادات بالعربية").fill("المراكز الطبية");
  await page.getByRole("button", { name: "قدّم العيادات" }).click();
  await page.getByRole("button", { name: "قدّم العيادات" }).click();
  await saved(page, page.getByRole("button", { name: "حفظ الأنشطة" }));
  await expect(page.getByText("تم حفظ الأنشطة")).toBeVisible();

  await page.getByLabel("النشاط", { exact: true }).selectOption("clinic");
  const card = page.getByRole("group", { name: "مزايا الانطلاقة" });
  const written = card.getByLabel("المزايا (عربي)");
  const original = await written.inputValue();
  await written.fill(`ميزة كتبتها الإدارة\n${original}`);
  await saved(page, card.getByRole("button", { name: "حفظ", exact: true }));
  await expect(card.getByRole("button", { name: "استرجاع النص الأصلي" })).toBeVisible();
  await shot(page, "admin-display", true);
  await card.scrollIntoViewIfNeeded();
  await shot(page, "admin-card");

  const visitorContext = await browser.newContext();
  const visitor = await visitorContext.newPage();
  await skipPwaInstallPopup(visitor);
  const pricing = visitor.locator("#pricing");
  // A page served by another part of the server may keep the old text for half a minute.
  await expect(async () => {
    await visitor.goto("/pricing?activity=clinic");
    await expect(pricing).toContainText("باقات المراكز الطبية", { timeout: 2000 });
    await expect(pricing).toContainText("الانطلاقة", { timeout: 2000 });
    await expect(pricing).toContainText("ميزة كتبتها الإدارة", { timeout: 2000 });
  }).toPass({ timeout: 45000 });
  const cookieNotice = visitor.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await expect(pricing.getByRole("group", { name: "نوع النشاط" }).getByRole("button").nth(0)).toHaveText("المراكز الطبية");
  await pricing.scrollIntoViewIfNeeded();
  await shot(visitor, "pricing-after", true);
  await visitorContext.close();

  // Back to the built-in texts, as the other tests expect them.
  await saved(page, card.getByRole("button", { name: "استرجاع النص الأصلي" }));
  await expect(card.getByRole("button", { name: "استرجاع النص الأصلي" })).toBeHidden();
  await plan.getByLabel("الاسم الظاهر (عربي)").fill("");
  await saved(page, plan.getByRole("button", { name: "حفظ" }));
  await clinics.getByLabel("اسم العيادات بالعربية").fill("");
  await page.getByRole("button", { name: "أخّر العيادات" }).click();
  await page.getByRole("button", { name: "أخّر العيادات" }).click();
  await saved(page, page.getByRole("button", { name: "حفظ الأنشطة" }));
  await page.reload();
  await expect(page.getByRole("group", { name: "العيادات", exact: true }).getByLabel("اسم العيادات بالعربية")).toHaveValue("");
  await expect(page.getByRole("form", { name: PLAN }).getByLabel("الاسم الظاهر (عربي)")).toHaveValue("");
});
