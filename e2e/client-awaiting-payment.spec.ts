import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.AWAITING_SHOTS_DIR || "";

test("a client added from the admin panel activates the account and lands on the payment", async ({ page, browser }) => {
  test.setTimeout(150000);
  if (shots) mkdirSync(shots, { recursive: true });
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);

  await page.goto("/linkly-admin007/clients");
  await page.getByRole("button", { name: "إضافة عميل" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("اسم الشركة / العميل").fill("عميل الدفع أولًا");
  await dialog.getByLabel("اسم صاحب الحساب").fill("نورة");
  await dialog.getByLabel("البريد الإلكتروني لصاحب الحساب").fill("pay-first@browser.test");
  await dialog.getByLabel("النشاط").selectOption({ index: 1 });
  await dialog.getByLabel("التصنيف").selectOption({ index: 1 });
  // Paying first is the default; the free trial stays one choice away and brings its date back.
  await expect(dialog.getByLabel("حالة الاشتراك")).toHaveValue("بانتظار الدفع");
  await expect(dialog.getByLabel("تاريخ التجديد")).toHaveCount(0);
  await dialog.getByLabel("حالة الاشتراك").selectOption("تجربة");
  await expect(dialog.getByLabel("تاريخ التجديد")).toBeVisible();
  await expect(dialog.getByLabel("دورة الفوترة")).toHaveValue("تجربة 3 أيام");
  await dialog.getByLabel("حالة الاشتراك").selectOption("بانتظار الدفع");
  await expect(dialog.getByLabel("دورة الفوترة")).toHaveValue("شهري");
  if (shots) await page.screenshot({ path: `${shots}/1-form.png` });
  await dialog.getByRole("button", { name: "مراجعة البيانات" }).click();
  await dialog.getByRole("button", { name: "تأكيد وإنشاء الحساب" }).click();
  const link = await dialog.getByLabel("رابط التفعيل").inputValue();
  await dialog.getByRole("button", { name: "تم", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "عميل الدفع أولًا" });
  await expect(row.getByText("بانتظار الدفع", { exact: true })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/2-list.png` });

  const client = await (await browser.newContext({ viewport: { width: 1100, height: 900 } })).newPage();
  // The browser tests have no payment gateway: stand in for the staged payment, and check that it is asked for without a click.
  let asked: unknown;
  await client.route("**/api/billing/checkout", (route) => {
    asked = route.request().postDataJSON();
    return route.fulfill({ json: { paymentId: "staged-by-test" } });
  });
  await client.goto(new URL(link).pathname + new URL(link).search);
  await client.locator('input[autocomplete="new-password"]').first().fill("Pay-first-Password-927");
  await client.locator('input[autocomplete="new-password"]').nth(1).fill("Pay-first-Password-927");
  await client.getByRole("button", { name: "تفعيل الحساب" }).click();
  await expect(client).toHaveURL(/\/billing\/pay\/staged-by-test$/);
  expect(asked).toMatchObject({ billingCycle: "شهري" });

  // Leaving without paying: the dashboard stays closed and says what is left.
  await client.goto("/dashboard");
  await expect(client.getByRole("heading", { name: "حسابك جاهز، باقي الدفع" })).toBeVisible();
  if (shots) await client.screenshot({ path: `${shots}/4-unpaid.png` });

  await page.goto("/linkly-admin007/payments?status=pending");
  await expect(page.getByText(/المدفوعات \(/).first()).toBeVisible();
  await expect(page.locator("td").filter({ hasText: "عميل الدفع أولًا" })).toHaveCount(0);
});
