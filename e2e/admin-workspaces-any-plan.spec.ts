import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

// Like e2e/workspaces.spec.ts, needs a deployment with the feature on: E2E_WORKSPACES=1.
test.skip(process.env.E2E_WORKSPACES !== "1", "needs E2E_WORKSPACES=1 (projects are off in the default test deployment)");

const shots = process.env.WORKSPACES_SHOTS_DIR || "";

test("an admin turns workspaces on for a client on a smaller plan", async ({ page }) => {
  test.setTimeout(120000);
  if (shots) mkdirSync(shots, { recursive: true });
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);

  const company = "شركة مساحات الباقة الأصغر";
  await page.goto("/linkly-admin007/clients");
  await page.getByRole("button", { name: "إضافة عميل" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("اسم الشركة / العميل").fill(company);
  await form.getByLabel("اسم صاحب الحساب").fill("نورة");
  await form.getByLabel("البريد الإلكتروني لصاحب الحساب").fill("any-plan@browser.test");
  await form.getByLabel("النشاط").selectOption({ index: 1 });
  await form.getByLabel("التصنيف").selectOption({ index: 1 });
  await form.getByLabel("حالة الاشتراك").selectOption("تجربة");
  await form.getByRole("button", { name: "مراجعة البيانات" }).click();
  await form.getByRole("button", { name: "تأكيد وإنشاء الحساب" }).click();
  await form.getByRole("button", { name: "تم", exact: true }).click();
  await page.getByRole("row").filter({ hasText: company }).getByRole("link", { name: "فتح الملف" }).click();
  await page.getByRole("tab", { name: "مساحات العمل" }).click();

  const on = page.getByLabel("تفعيل مساحات العمل لهذا الحساب");
  await on.check();
  await expect(page.getByText("اكتب عدد المساحات الإضافية")).toBeVisible();
  await page.locator("#ws-extra").fill("2");
  await expect(page.getByText("اكتب عدد المساحات الإضافية")).toHaveCount(0);
  await page.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(page.getByText("تم حفظ إعدادات مساحات العمل")).toBeVisible();

  await page.reload();
  await page.getByRole("tab", { name: "مساحات العمل" }).click();
  await expect(on).toBeChecked();
  await expect(page.locator("#ws-extra")).toHaveValue("2");
  if (shots) {
    await page.locator("dl.ds-fieldset-hint").last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}/workspaces.png`, animations: "disabled" });
  }
});
