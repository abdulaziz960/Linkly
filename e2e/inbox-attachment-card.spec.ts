import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

/**
 * A picked file waits in one review card. Cancelling it, picking another and a failed send must never leave copies
 * of the card behind (they shared a React key with the conversation summary card, and stale ones stayed on screen).
 */
test("the attachment card shows once, and a file over the limit is refused with the limit named", async ({ page, request }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "browser-number-id" },
    contacts: [{ wa_id: "966555000077", profile: { name: "عميل تجربة المرفقات" } }],
    messages: [{ id: "attachment-card-inbound-1", from: "966555000077", timestamp: String(Math.floor(Date.now() / 1000) - 5), type: "text", text: { body: "أرسل لي الملف التعريفي" } }]
  } }] }] });
  const inbound = await request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
  expect(inbound.ok()).toBeTruthy();
  // Sending is answered here, as a failure, so nothing goes to Meta.
  await page.route("**/api/conversations/*/messages", (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 502, json: { ok: false, error: "تعذر رفع الملف إلى واتساب" } })
    : route.continue());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  const cookies = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookies.isVisible()) await cookies.getByRole("button", { name: "رفض", exact: true }).click();
  await page.getByRole("button", { name: /^عميل تجربة المرفقات،/ }).click();

  const documentInput = page.locator('input[type="file"][accept*=".pdf"]');
  const cards = page.locator(".composer-attachment");
  const pdf = (name: string, bytes = 2048) => ({ name, mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(bytes, 32)]) });

  for (let round = 1; round <= 3; round += 1) {
    await documentInput.setInputFiles(pdf(`الملف ${round}.pdf`));
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(`الملف ${round}.pdf`);
    await cards.getByRole("button", { name: "إلغاء", exact: true }).click();
    await expect(cards).toHaveCount(0);
  }

  await documentInput.setInputFiles(pdf("الملف التعريفي.pdf"));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await cards.getByRole("button", { name: "إرسال المرفق", exact: true }).click();
    await expect(page.getByText("تعذر رفع الملف إلى واتساب").first()).toBeVisible();
    await expect(cards.getByRole("button", { name: "إرسال المرفق", exact: true })).toBeEnabled();
    await expect(cards).toHaveCount(1);
  }
  await cards.getByRole("button", { name: "إلغاء", exact: true }).click();
  await expect(cards).toHaveCount(0);

  // Over 20 MB: refused before it is read or sent.
  await documentInput.setInputFiles(pdf("كبير.pdf", 20 * 1024 * 1024 + 1));
  await expect(page.getByText("حجم المرفق أكبر من الحد المسموح (20 ميجابايت).").first()).toBeVisible();
  await expect(cards).toHaveCount(0);
  expect(errors).toEqual([]);
});
