import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.AWAITING_SHOTS_DIR || "";

test("an admin turns a trial client into one awaiting payment, and the delete window says why it is locked", async ({ page }) => {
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

  const company = "شركة تجربة التحويل";
  await page.goto("/linkly-admin007/clients");
  await page.getByRole("button", { name: "إضافة عميل" }).first().click();
  const form = page.getByRole("dialog");
  await form.getByLabel("اسم الشركة / العميل").fill(company);
  await form.getByLabel("اسم صاحب الحساب").fill("نورة");
  await form.getByLabel("البريد الإلكتروني لصاحب الحساب").fill("convert@browser.test");
  await form.getByLabel("النشاط").selectOption({ index: 1 });
  await form.getByLabel("التصنيف").selectOption({ index: 1 });
  await form.getByLabel("حالة الاشتراك").selectOption("تجربة");
  await form.getByRole("button", { name: "مراجعة البيانات" }).click();
  await form.getByRole("button", { name: "تأكيد وإنشاء الحساب" }).click();
  await form.getByRole("button", { name: "تم", exact: true }).click();
  await page.getByRole("row").filter({ hasText: company }).getByRole("link", { name: "فتح الملف" }).click();

  // Part of the name keeps the button locked, and the window says so.
  await page.getByRole("button", { name: "حذف العميل" }).click();
  const remove = page.getByRole("dialog");
  await remove.getByRole("textbox").fill("تجربة التحويل");
  await expect(remove.getByRole("status")).toContainText("النص غير مطابق");
  await expect(remove.getByRole("button", { name: "حذف نهائي" })).toBeDisabled();
  if (shots) await page.screenshot({ path: `${shots}/delete.png`, animations: "disabled" });
  await remove.getByRole("textbox").fill(company);
  await expect(remove.getByRole("button", { name: "حذف نهائي" })).toBeEnabled();
  await expect(remove.getByRole("status")).toHaveCount(0);
  await remove.getByRole("button", { name: "إلغاء" }).click();

  await page.getByRole("button", { name: "تحويل إلى بانتظار الدفع" }).click();
  const convert = page.getByRole("dialog");
  await convert.getByLabel(/السعر الشهري/).fill("300");
  if (shots) await page.screenshot({ path: `${shots}/convert.png`, animations: "disabled" });
  await convert.getByRole("button", { name: "تحويل", exact: true }).click();
  await expect(convert).toHaveCount(0);
  await expect(page.locator(".ds-profile-hero").getByText("بانتظار الدفع", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "تحويل إلى بانتظار الدفع" })).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/after.png` });
});
