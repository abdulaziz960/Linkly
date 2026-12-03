import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.QUOTE_SHOTS_DIR || "";

async function signInAsAdmin(page: Page) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);
}

test("an admin writes a quotation, sends it, and the client approves it from the link", async ({ page, browser }) => {
  test.setTimeout(180000);
  if (shots) mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInAsAdmin(page);

  await page.goto("/linkly-admin007/quotes");
  await expect(page.getByText("لا توجد عروض أسعار بعد")).toBeVisible();
  // The account a client transfers to is filled in here (a sample IBAN); it then shows on the quote and its payment page.
  const bank = page.locator("details", { hasText: "الحساب البنكي للتحويل" });
  await bank.getByLabel("اسم البنك").fill("بنك الاختبار");
  await bank.getByLabel("اسم صاحب الحساب").fill("شركة الاختبار");
  await bank.getByLabel("رقم الآيبان").fill("SA03 8000 0000 6080 1016 7518");
  await bank.getByRole("button", { name: "حفظ الحساب" }).click();
  await expect(bank.getByRole("alert")).toContainText("رقم الآيبان غير صحيح");
  await bank.getByLabel("رقم الآيبان").fill("SA03 8000 0000 6080 1016 7519");
  await bank.getByRole("button", { name: "حفظ الحساب" }).click();
  await expect(page.getByText("حُفظت بيانات الحساب البنكي")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/bank-card.png` });
  await page.getByRole("link", { name: "عرض سعر جديد" }).first().click();
  await expect(page).toHaveURL(/quotes\/new/);

  await page.getByLabel("اسم العميل (يظهر في «مقدم إلى»)").fill("ELECT");
  await page.getByLabel("البريد الإلكتروني (يصله رابط العرض)").fill("client@example.com");
  await page.getByLabel("الشخص المسؤول").fill("ماجد");
  await page.getByLabel("الرقم الضريبي").fill("312152534500003");
  // Each service picked brings its own line; the messages line suggests its price from what was filled in.
  await page.getByRole("button", { name: /رسائل واتساب ترويجية/ }).click();
  await page.getByRole("button", { name: /إعداد وتجهيز الرقم/ }).click();
  await page.getByRole("button", { name: /التوثيق التجاري/ }).click();
  // The client's workspace is made on the Individuals plan unless the quote has a line for another plan (the test database has no Individuals plan,
  // so a plan line, priced at zero here to keep the totals, picks the plan it is made on).
  await expect(page.getByText("باقة مساحة العميل")).toBeVisible();
  await page.getByRole("button", { name: /باقة اختبار المتصفح/ }).click();
  const planCard = page.locator(".quote-line", { hasText: "باقة المساحة" });
  await planCard.getByLabel("سعر الوحدة (ر.س)").fill("0");

  const messagesCard = page.locator(".quote-line", { hasText: "رسائل واتساب ترويجية" });
  await expect(messagesCard.getByLabel("سعر الوحدة (ر.س)")).toHaveValue("22500");
  await messagesCard.getByLabel("عدد الرسائل").fill("100000");
  await expect(messagesCard.getByLabel("سعر الوحدة (ر.س)")).toHaveValue("30000");
  await messagesCard.getByLabel("عدد الرسائل").fill("75000");
  await expect(messagesCard.getByLabel("اسم البند")).toHaveValue("رسائل واتساب ترويجية إلى 75,000 رقم");
  await expect(page.locator(".quote-total")).toContainText("29,325");

  // The AI buttons: one under each service (its description), one for the cover and terms, one on the side for everything.
  await messagesCard.getByLabel("الوصف (يظهر تحت البند في العرض)").fill("");
  await messagesCard.getByRole("button", { name: /اكتب الوصف بالذكاء الاصطناعي/ }).click();
  await expect(messagesCard.getByLabel("الوصف (يظهر تحت البند في العرض)")).toHaveValue("رسوم ميتا: 0.216 ريال للرسالة · خدمة لنكلي: 0.084 ريال للرسالة");
  await page.getByRole("button", { name: /اكتب الغلاف والشروط بالذكاء الاصطناعي/ }).click();
  await expect(page.getByLabel("العنوان الرئيسي")).toHaveValue("نصل برسالتك إلى عملائك");
  await page.getByLabel("العنوان الرئيسي").fill("");
  await page.getByRole("button", { name: /صياغة العرض كاملًا بالذكاء الاصطناعي/ }).click();
  await expect(page.getByLabel("العنوان الرئيسي")).toHaveValue("نصل برسالتك إلى عملائك");
  await expect(page.locator(".quote-line").nth(1).getByLabel("الوصف (يظهر تحت البند في العرض)")).toHaveValue("تهيئة الرقم وربطه بمنصة لنكلي");
  await expect(page.locator(".quote-total")).toContainText("29,325"); // the prices never move
  // The preview opens as a pop-up over the form and closes back to it.
  await page.getByRole("button", { name: "معاينة العرض" }).click();
  const preview = page.getByRole("dialog", { name: "معاينة عرض السعر" });
  await expect(preview.locator(".qd")).toBeVisible();
  await expect(preview.locator(".qd-total-value")).toContainText("29,325");
  if (shots) await page.screenshot({ path: `${shots}/preview-popup.png` });
  await preview.getByRole("button", { name: "إغلاق", exact: true }).last().click();
  await expect(preview).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/editor.png`, fullPage: true });

  await page.getByRole("button", { name: "إرسال للعميل بالإيميل" }).click();
  await page.getByRole("dialog", { name: "إرسال العرض للعميل؟" }).getByRole("button", { name: "إرسال", exact: true }).click();
  const link = await page.getByRole("dialog", { name: "تم إرسال العرض" }).locator("input").inputValue();
  expect(link).toMatch(/\/q\/[A-Za-z0-9_-]{40,}$/);
  await page.getByRole("dialog", { name: "تم إرسال العرض" }).getByRole("button", { name: "تمام" }).click();
  await expect(page.locator(".ds-badge", { hasText: "مُرسل" }).first()).toBeVisible();

  // A sent quote can still be edited: it is saved in place and the client sees the change on the same link.
  const stale = await browser.newPage();
  await stale.goto(link);
  await page.getByRole("button", { name: "تعديل العرض", exact: true }).click();
  await page.getByLabel("مدة الاشتراك").selectOption({ label: "3 أشهر" });
  if (shots) await page.screenshot({ path: `${shots}/sent-editing.png` });
  await page.getByRole("button", { name: /حفظ التعديلات/ }).click();
  await page.getByRole("dialog", { name: "حفظ التعديلات؟" }).getByRole("button", { name: "حفظ التعديلات" }).click();
  await expect(page.getByText("عُدّل العرض بعد الإرسال")).toBeVisible();
  await expect(page.locator(".ds-badge", { hasText: "مُرسل" }).first()).toBeVisible();
  // A page opened before the change cannot approve what it does not show.
  stale.once("dialog", (dialog) => void dialog.accept());
  await stale.getByRole("button", { name: "اعتماد العرض" }).click();
  await expect(stale.getByText(/حدّثنا هذا العرض/)).toBeVisible();
  await expect(stale.locator(".quote-actions-total span")).toHaveText("3 أشهر · سداد فوري");
  await stale.close();

  // The client, with no login at all, opens the link and approves.
  const client = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
  await client.goto(link);
  await expect(client.locator(".qd")).toBeVisible();
  await expect(client.locator(".qd-total-value")).toContainText("29,325");
  await expect(client.locator(".qd-cards")).toContainText("ELECT");
  await expect(client.locator(".quote-actions-total span")).toHaveText("3 أشهر · سداد فوري");
  if (shots) await client.locator(".quote-actions").screenshot({ path: `${shots}/client-actions.png` });
  if (shots) await client.screenshot({ path: `${shots}/client-page.png`, fullPage: true });
  client.once("dialog", (dialog) => void dialog.accept());
  await client.getByRole("button", { name: "اعتماد العرض" }).click();
  await expect(client.getByText(/تم اعتماد العرض وجهّزنا مساحتكم/)).toBeVisible();
  await expect(client.getByRole("button", { name: "اعتماد العرض" })).toHaveCount(0);
  await expect(client.locator(".qd-bank")).toContainText("SA03 8000 0000 6080 1016 7519");
  if (shots) { await client.evaluate(() => window.scrollTo(0, 0)); await client.screenshot({ path: `${shots}/client-approved.png` }); }
  // Without signing in, the client reaches the payment page: the quote's total and the account to transfer to.
  await client.getByRole("link", { name: /ادفع الآن/ }).click();
  await expect(client).toHaveURL(/\/q\/[^/]+\/pay$/);
  await expect(client.locator(".quote-pay-total")).toContainText("29,325");
  await expect(client.locator(".qd-bank")).toContainText("بنك الاختبار");
  if (shots) {
    await client.waitForTimeout(4000);
    await client.screenshot({ path: `${shots}/pay-page.png`, fullPage: true });
    await client.setViewportSize({ width: 390, height: 844 });
    await client.screenshot({ path: `${shots}/pay-page-mobile.png`, fullPage: true });
  }
  await client.close();

  // Approval made the workspace and put the amount waiting; the platform team confirms the transfer.
  await page.goto("/linkly-admin007/quotes");
  const row = page.locator("tr", { hasText: "ELECT" });
  await expect(row.locator(".ds-badge", { hasText: "معتمد" })).toBeVisible();
  await expect(row.locator(".ds-badge", { hasText: "بانتظار الدفع" })).toBeVisible();
  await row.getByRole("link", { name: /Q-00001/ }).click();
  await expect(page.locator(".quote-after")).toContainText("أُنشئت وأُرسل رابط التفعيل");
  await expect(page.locator(".quote-after").getByRole("button", { name: "نسخ رابط السداد" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/after-approval.png`, fullPage: true });
  await page.getByRole("button", { name: "تم استلام الدفع" }).first().click();
  await page.getByRole("dialog", { name: "تأكيد استلام الدفع؟" }).getByRole("button", { name: "تم استلام الدفع" }).click();
  await expect(page.locator(".quote-after")).toContainText("مؤكد، والاشتراك مفعّل");
  await page.goto("/linkly-admin007/quotes");
  await expect(page.locator("tr", { hasText: "ELECT" }).locator(".ds-badge", { hasText: "مدفوع" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/list.png` });
});

test("a quote for a client who already has a workspace is recorded as approved and paid without making a new workspace", async ({ page }) => {
  test.setTimeout(180000);
  if (shots) mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInAsAdmin(page);
  await page.goto("/linkly-admin007/quotes/new");

  // The first test left a workspace for ELECT: the quote is linked to it instead of making another.
  await page.getByLabel(/عميل موجود في لنكلي/).selectOption({ label: /ELECT/ as unknown as string }).catch(async () => {
    const option = page.locator(".quote-existing option", { hasText: "ELECT" }).first();
    await page.getByLabel(/عميل موجود في لنكلي/).selectOption(await option.getAttribute("value") ?? "");
  });
  await expect(page.getByText("لن تُنشأ مساحة جديدة ولن يتغير اشتراكه")).toBeVisible();
  await expect(page.getByLabel("اسم العميل (يظهر في «مقدم إلى»)")).toHaveValue("ELECT");
  await page.getByLabel("تاريخ العرض").fill("2026-10-29");
  await page.getByRole("button", { name: /رسائل واتساب ترويجية/ }).click();
  await page.getByRole("button", { name: /إعداد وتجهيز الرقم/ }).click();
  await page.getByRole("button", { name: /التوثيق التجاري/ }).click();
  await expect(page.locator(".quote-total")).toContainText("29,325");
  await expect(page.getByRole("button", { name: /باقة اختبار المتصفح/ })).toHaveCount(0); // no plan lines for an existing client

  // Any number of months can be typed.
  await page.getByLabel("مدة الاشتراك").selectOption({ label: "مخصص (أحدد عدد الأشهر)" });
  await page.getByLabel("عدد الأشهر", { exact: true }).fill("9");
  if (shots) await page.getByLabel("مدة الاشتراك").locator("xpath=ancestor::section[1]").screenshot({ path: `${shots}/cycle-custom.png` });
  // The client takes the service for three months.
  await page.getByLabel("مدة الاشتراك").selectOption({ label: "3 أشهر" });
  if (shots) await page.getByLabel("مدة الاشتراك").locator("xpath=ancestor::section[1]").screenshot({ path: `${shots}/cycle-setting.png` });

  // This one quote does not show the bank details: the preview has none, and the choice is kept with the quote.
  const bankSwitch = page.getByRole("switch", { name: "إظهار البيانات البنكية" });
  await expect(bankSwitch).toBeChecked();
  await bankSwitch.click();
  await expect(bankSwitch).not.toBeChecked();
  if (shots) await page.screenshot({ path: `${shots}/bank-switch-off.png` });
  await page.getByRole("button", { name: "معاينة العرض" }).click();
  const preview = page.getByRole("dialog", { name: "معاينة عرض السعر" });
  await expect(preview.locator(".qd")).toBeVisible();
  await expect(preview.locator(".qd-bank")).toHaveCount(0);
  await preview.getByRole("button", { name: "إغلاق", exact: true }).last().click();
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page).toHaveURL(/quotes\/(?!new)[^/]+$/);
  await page.reload();
  await expect(bankSwitch).not.toBeChecked();
  await expect(page.getByLabel("مدة الاشتراك")).toHaveValue("ربع سنوي");

  await page.getByRole("button", { name: /تسجيل كمعتمد/ }).click();
  await page.getByRole("dialog", { name: "تسجيل اعتماد العميل؟" }).getByRole("button", { name: "تسجيل الاعتماد" }).click();
  await expect(page.locator(".quote-after")).toContainText("مساحة العميل الحالية، لا يتغير اشتراكه");
  if (shots) await page.screenshot({ path: `${shots}/existing-client.png`, fullPage: true });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.locator(".quote-after").getByRole("button", { name: "نسخ رابط السداد" }).click();
  const payLink = await page.evaluate(() => navigator.clipboard.readText());
  const payer = await page.context().newPage();
  await payer.goto(new URL(payLink).pathname);
  await expect(payer.locator(".quote-pay-total")).toContainText("29,325");
  await expect(payer.locator(".qd-bank")).toHaveCount(0);
  expect(await payer.content()).not.toContain("SA03");
  if (shots) await payer.screenshot({ path: `${shots}/pay-page-hidden.png`, fullPage: true });
  await payer.close();
  await page.getByRole("button", { name: "تم استلام الدفع" }).first().click();
  await page.getByRole("dialog", { name: "تأكيد استلام الدفع؟" }).getByRole("button", { name: "تم استلام الدفع" }).click();
  await expect(page.locator(".quote-after")).toContainText("وأُضيفت رسائل العرض لرصيده");
  await page.goto("/linkly-admin007/quotes");
  await expect(page.locator("tr", { hasText: "Q-00002" }).locator(".ds-badge", { hasText: "مدفوع" })).toBeVisible();
});

test("an uploaded PDF quotation is linked to a client with its amounts, approved, and counted once the transfer is confirmed", async ({ page }) => {
  test.setTimeout(180000);
  if (shots) mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signInAsAdmin(page);
  await page.goto("/linkly-admin007/quotes");
  await page.getByRole("link", { name: "رفع عرض جاهز (PDF)" }).click();
  await expect(page).toHaveURL(/quotes\/upload/);

  await page.locator('input[type="file"]').setInputFiles({ name: "S00121.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF") });
  const option = page.locator(".quote-existing option", { hasText: "ELECT" }).first();
  await page.getByLabel(/عميل موجود في لنكلي/).selectOption(await option.getAttribute("value") ?? "");
  await page.getByLabel("الرقم المرجعي (مثل S00121)").fill("S00121");
  await page.getByLabel("تاريخ العرض").fill("2026-10-29");
  await page.getByLabel("المبلغ دون الضريبة (ر.س)").fill("25500");
  await page.getByLabel(/عدد الرسائل في العرض/).fill("75000");
  await expect(page.locator(".quote-total")).toContainText("29,325");
  if (shots) await page.screenshot({ path: `${shots}/upload-form.png`, fullPage: true });
  await page.getByRole("button", { name: "رفع العرض وربطه بالعميل" }).click();

  await expect(page).toHaveURL(/quotes\/[^/]+$/);
  await expect(page.getByText("عرض مرفوع", { exact: true })).toBeVisible();
  await expect(page.locator("iframe[title='ملف العرض']")).toBeVisible();
  await page.getByRole("button", { name: /تسجيل كمعتمد/ }).click();
  await page.getByRole("dialog", { name: "تسجيل اعتماد العميل؟" }).getByRole("button", { name: "تسجيل الاعتماد" }).click();
  await expect(page.locator(".quote-after")).toContainText("مساحة العميل الحالية");
  if (shots) await page.screenshot({ path: `${shots}/upload-approved.png`, fullPage: true });
  await page.getByRole("button", { name: "تم استلام الدفع" }).first().click();
  await page.getByRole("dialog", { name: "تأكيد استلام الدفع؟" }).getByRole("button", { name: "تم استلام الدفع" }).click();
  await expect(page.locator(".quote-after")).toContainText("مؤكد");
  await page.goto("/linkly-admin007/quotes");
  const row = page.locator("tr", { hasText: "S00121" });
  await expect(row.locator(".ds-badge", { hasText: "مدفوع" })).toBeVisible();
  await expect(row.getByText("مرفوع", { exact: true })).toBeVisible();
});
