import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const confirm = (page: Page) => page.locator(".ui-dialog-confirm").click();

async function signIn(page: Page, email: string, landing: RegExp) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(landing);
}

test("a customer is never offered the clinic switch", async ({ page }) => {
  await signIn(page, "owner@browser.test", /dashboard/);
  const view = page.locator(".pipeline-view");
  // The page must have heard whether it is offered the switch before its absence means anything.
  const settings = page.waitForResponse((response) => response.url().endsWith("/api/clinic/settings"));
  await page.goto("/dashboard?view=pipeline");
  await settings;
  await view.getByRole("tab", { name: "المواعيد" }).click();
  await expect(view.getByRole("group", { name: "امتلاء الأيام القادمة" })).toBeVisible();
  await expect(view.getByRole("button", { name: "تفعيل نظام العيادة" })).toHaveCount(0);
  const shots = process.env.CLINIC_SHOTS_DIR;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, "customer.png") });
  }
  const refused = await page.request.put("/api/clinic/settings", { data: { enabled: true }, headers: { Origin: "http://localhost:3217" } });
  expect(refused.status()).toBe(403);
});

test("a clinic adds doctors, books without clashes, and keeps patient files", async ({ page }) => {
  test.setTimeout(180000);
  // Linkly's own account: the one that is offered the switch.
  await signIn(page, "admin@browser.test", /linkly-admin007/);
  const shots = process.env.CLINIC_SHOTS_DIR;
  if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
  await page.setViewportSize({ width: 1360, height: 900 });
  const view = page.locator(".pipeline-view");

  try {
    await page.goto("/dashboard?view=pipeline");
    await view.getByRole("tab", { name: "المواعيد" }).click();
    await view.getByRole("button", { name: "تفعيل نظام العيادة" }).click();
    await confirm(page);
    await expect(view.getByRole("tab", { name: "الأطباء" })).toBeVisible();
    await expect(view.getByRole("tab", { name: "المشاريع" })).toHaveCount(0);

    // --- doctors
    await view.getByRole("tab", { name: "الأطباء" }).click();
    for (const [name, specialty] of [["د. أحمد", "أسنان"], ["د. نورة", "جلدية"]]) {
      await view.getByRole("button", { name: "إضافة طبيب" }).first().click();
      const dialog = page.getByRole("dialog", { name: "إضافة طبيب" });
      await dialog.getByLabel("اسم الطبيب").fill(name);
      await dialog.getByLabel("التخصص أو العيادة").fill(specialty);
      for (const day of ["الجمعة", "السبت"]) await dialog.getByRole("button", { name: day, exact: true }).click();
      // A branch is added from the doctor's own window and is chosen for them.
      const branch = name === "د. أحمد" ? "فرع العليا" : "فرع الشمال";
      await dialog.getByRole("button", { name: "＋ إضافة فرع" }).click();
      const branchDialog = page.getByRole("dialog", { name: "إضافة فرع للعيادة" });
      await branchDialog.getByLabel("اسم الفرع").fill(branch);
      await branchDialog.getByLabel(/العنوان \(اختياري\)/).fill("الرياض");
      await branchDialog.getByLabel(/خرائط Google/).fill("https://maps.app.goo.gl/example");
      if (name === "د. أحمد") await shot("6-branch-form");
      await branchDialog.getByRole("button", { name: "حفظ الفرع" }).click();
      await expect(branchDialog).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: "الفرع", exact: true })).toContainText(branch);
      if (name === "د. أحمد") await shot("7-doctor-with-branch");
      await dialog.getByRole("button", { name: "حفظ", exact: true }).click();
      await expect(view.getByRole("article", { name })).toBeVisible();
    }
    await shot("2-doctors");

    // Branches saved earlier are listed by name in the doctor's window, and one can be picked.
    await view.getByRole("article", { name: "د. نورة" }).getByRole("button", { name: "تعديل" }).click();
    const edit = page.getByRole("dialog", { name: "تعديل طبيب" });
    await edit.getByRole("button", { name: "الفرع", exact: true }).click();
    await expect(page.getByRole("option", { name: "فرع العليا" })).toBeVisible();
    await expect(page.getByRole("option", { name: "فرع الشمال" })).toBeVisible();
    await expect(page.getByRole("option")).toHaveText(["بدون فرع", "فرع العليا", "فرع الشمال"]);
    await shot("9-pick-existing-branch");
    await page.getByRole("option", { name: "فرع الشمال" }).click();
    await edit.getByRole("button", { name: "حفظ", exact: true }).click();
    await expect(edit).toHaveCount(0);
    await expect(view.getByRole("article", { name: "د. نورة" })).toContainText("فرع الشمال");

    await view.getByRole("tab", { name: "فروع العيادة" }).click();
    await expect(view.getByRole("article", { name: "فرع العليا" })).toBeVisible();
    await view.getByRole("article", { name: "فرع العليا" }).getByRole("button", { name: "حذف" }).click();
    await confirm(page);
    await expect(view.getByRole("alert")).toContainText("انقلهم");
    await shot("8-branches");

    // --- appointments: tomorrow, so every time is still to come
    await view.getByRole("tab", { name: "المواعيد" }).click();
    const days = view.getByRole("group", { name: "اختيار اليوم" }).getByRole("button");
    await days.nth(1).click();
    const book = async (slot: string, name: string, phone: string) => {
      await view.getByRole("button", { name: slot }).click();
      const dialog = page.getByRole("dialog", { name: "حجز موعد" });
      await dialog.getByLabel("اسم المراجع").fill(name);
      await dialog.getByLabel("جوال المراجع").fill(phone);
      await dialog.getByRole("button", { name: "تأكيد الحجز" }).click();
      await expect(dialog).toHaveCount(0);
    };
    await book("حجز 4:00 م مع د. أحمد", "مراجع تجريبي", "0501112233");
    await book("حجز 5:00 م مع د. نورة", "مراجعة تجريبية", "0501112244");
    await book("حجز 6:30 م مع د. أحمد", "مراجع ثالث", "0501112255");
    // A held time offers no second booking.
    await expect(view.getByRole("button", { name: "حجز 4:00 م مع د. أحمد" })).toHaveCount(0);
    await view.getByRole("button", { name: /مراجع تجريبي/ }).click();
    const appointment = page.getByRole("dialog", { name: "الموعد" });
    await appointment.getByRole("button", { name: "نقل الموعد" }).click();
    await appointment.getByRole("group", { name: "الأوقات المتاحة" }).getByRole("button", { name: "7:00 م" }).click();
    await appointment.getByRole("button", { name: "تأكيد النقل" }).click();
    await expect(appointment).toHaveCount(0);
    await expect(view.getByRole("button", { name: "حجز 4:00 م مع د. أحمد" })).toBeVisible();
    await view.getByRole("button", { name: /مراجع ثالث/ }).click();
    await page.getByRole("dialog", { name: "الموعد" }).getByRole("button", { name: "حضر", exact: true }).click();
    await expect(view.getByRole("button", { name: /مراجع ثالث.*حضر/ })).toBeVisible();
    await view.getByRole("tab", { name: "المواعيد" }).scrollIntoViewIfNeeded();
    await view.getByRole("tablist").evaluate((node) => node.scrollIntoView({ block: "start" }));
    await shot("1-schedule");

    // --- patient file
    await view.getByRole("tab", { name: "ملفات المراجعين" }).click();
    await view.getByRole("button", { name: "ملف جديد" }).click();
    const form = page.getByRole("dialog", { name: "ملف مراجع جديد" });
    await form.getByLabel("اسم المراجع").fill("مراجع تجريبي");
    await form.getByLabel("الجوال").fill("0501112233");
    await form.getByLabel("الحساسية").fill("حساسية من البنسلين");
    await form.getByRole("button", { name: "حفظ", exact: true }).click();
    const file = page.getByRole("dialog", { name: "مراجع تجريبي" });
    await expect(file).toContainText("حساسية من البنسلين");
    await file.getByLabel("الملاحظة").fill("مراجعة دورية، لا شكوى.");
    await file.getByRole("button", { name: "إضافة الملاحظة" }).click();
    await expect(file.getByText("مراجعة دورية، لا شكوى.")).toBeVisible();
    await shot("3-patient-file");
    await file.getByRole("button", { name: "إغلاق" }).click();

    // --- the booking step is offered in the auto-reply builder
    await page.goto("/dashboard?view=pipeline");
    await expect(view.getByRole("tab", { name: "المواعيد" })).toHaveAttribute("aria-selected", "true");

    // --- phone
    await page.setViewportSize({ width: 390, height: 844 });
    await view.getByRole("group", { name: "اختيار اليوم" }).getByRole("button").nth(1).click();
    await expect(view.getByRole("button", { name: /مراجعة تجريبية/ })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    // The wide day table scrolls inside its own box; nothing around it sticks out of the screen.
    const box = await view.locator("table").evaluate((node) => { const rect = node.parentElement!.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: window.innerWidth }; });
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.right).toBeLessThanOrEqual(box.width + 1);
    await view.getByRole("tablist").evaluate((node) => node.scrollIntoView({ block: "start" }));
    await shot("4-phone");
    await view.locator("table").evaluate((node) => node.scrollIntoView({ block: "start" }));
    await shot("5-phone-table");
  } finally {
    // The other browser tests expect this workspace as they found it.
    await page.request.put("/api/clinic/settings", { data: { enabled: false }, headers: { Origin: "http://localhost:3217" } });
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/dashboard?view=pipeline");
  await expect(view.getByRole("tab", { name: "المشاريع" })).toBeVisible();
});
