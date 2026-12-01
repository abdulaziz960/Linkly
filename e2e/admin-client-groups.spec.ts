import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("an admin classifies a client as Audience or private and filters the list by it", async ({ page }) => {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);

  // A new client is created with its group chosen.
  await page.goto("/linkly-admin007/clients");
  await page.getByRole("button", { name: "إضافة عميل" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("اسم الشركة / العميل").fill("عميل التصنيف");
  await dialog.getByLabel("اسم صاحب الحساب").fill("صاحب التصنيف");
  await dialog.getByLabel("البريد الإلكتروني لصاحب الحساب").fill("group-owner@browser.test");
  await dialog.getByLabel("التصنيف").selectOption({ label: "أودينس" });
  await dialog.getByLabel("النشاط").selectOption({ label: "العيادات" });
  await dialog.getByRole("button", { name: "مراجعة البيانات" }).click();
  await dialog.getByRole("button", { name: "تأكيد وإنشاء الحساب" }).click();
  await expect(dialog.getByRole("button", { name: "تم", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "تم", exact: true }).click();

  const filter = page.getByRole("radiogroup", { name: "تصفية حسب التصنيف" });
  const row = page.getByRole("row").filter({ hasText: "عميل التصنيف" });
  await filter.getByRole("radio", { name: /^أودينس/ }).click();
  await expect(row).toBeVisible();
  await filter.getByRole("radio", { name: /^خاص/ }).click();
  await expect(row).toHaveCount(0);

  // Changed to private in its row's column, it moves to the other list.
  await filter.getByRole("radio", { name: /^كل العملاء/ }).click();
  await row.getByLabel("تصنيف عميل التصنيف").selectOption("private");
  await filter.getByRole("radio", { name: /^خاص/ }).click();
  await expect(row).toBeVisible();

  // And from the profile page.
  await row.getByRole("link", { name: "فتح الملف" }).click();
  const select = page.getByLabel("تصنيف العميل");
  await expect(select).toHaveValue("private");
  // The activity chosen when adding the client is the one its dashboard follows.
  await expect(page.getByLabel("نشاط العميل")).toHaveValue("clinic");
  await select.selectOption("audience");
  await expect(page.getByText("التصنيف: أودينس").last()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("تصنيف العميل")).toHaveValue("audience");
});
