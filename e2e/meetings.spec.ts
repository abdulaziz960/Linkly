import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("the team opens booking, a visitor books a meeting, and it shows in the admin panel", async ({ page, context }) => {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);

  await page.goto("/linkly-admin007/meetings");
  await page.getByRole("switch", { name: "فتح الحجز للزوار" }).click();
  await page.getByLabel("كم موعدًا تستقبل في اليوم").fill("4");
  await expect(page.getByText("meetings@browser.test")).toBeVisible();
  await page.getByRole("button", { name: "حفظ الإعدادات" }).click();
  await expect(page.getByText("تم حفظ الإعدادات")).toBeVisible();

  const visitor = await context.browser()!.newPage({ viewport: { width: 390, height: 844 } });
  await visitor.goto("/meeting");
  const notice = visitor.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await notice.isVisible()) await notice.getByRole("button", { name: "رفض", exact: true }).click();
  // The calendar offers only the open days; picking another one changes the times offered.
  const calendar = visitor.getByRole("group", { name: "اختر اليوم" });
  const openDays = calendar.locator("button[data-date]:enabled");
  await expect(openDays.first()).toHaveAttribute("aria-pressed", "true");
  if ((await openDays.count()) > 1) {
    await openDays.nth(1).click();
    await expect(openDays.nth(1)).toHaveAttribute("aria-pressed", "true");
  }
  await visitor.getByRole("group", { name: "اختر الوقت (بتوقيت الرياض)" }).getByRole("button").first().click();
  await visitor.getByLabel("الاسم", { exact: true }).fill("زائر المتصفح");
  await visitor.getByLabel("البريد الإلكتروني").fill("visitor@browser.test");
  await visitor.getByLabel("رقم الجوال").fill("0501234567");
  await visitor.getByRole("button", { name: "احجز الموعد" }).click();
  await expect(visitor.getByRole("heading", { name: "تم حجز موعدك" })).toBeVisible();
  // Google is not reachable in the test: the booking stands and the link is promised by email.
  await expect(visitor.getByText("سنرسل لك رابط الاجتماع على بريدك قبل الموعد")).toBeVisible();
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await visitor.close();

  await page.reload();
  const row = page.getByRole("row").filter({ hasText: "زائر المتصفح" });
  await expect(row).toContainText("محجوز");
  await expect(row.getByRole("button", { name: "إنشاء الرابط وإرساله" })).toBeVisible();
});
