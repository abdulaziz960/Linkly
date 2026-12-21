import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

/**
 * A file from the inbox goes up as raw bytes in a multipart form (not base64 in JSON), and its card shows how much
 * has gone up. The browser workspace has no WhatsApp access token, so the server turns the send away after reading
 * the file: that is far enough to show the real route takes the form.
 */
test("a picked file goes up as raw bytes and the card shows the upload's progress", async ({ page, request }) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "browser-number-id" },
    contacts: [{ wa_id: "966555000066", profile: { name: "عميل تجربة الرفع" } }],
    messages: [{ id: "attachment-upload-inbound-1", from: "966555000066", timestamp: String(Math.floor(Date.now() / 1000) - 5), type: "text", text: { body: "أرسل لي الملف" } }]
  } }] }] });
  const inbound = await request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
  expect(inbound.ok()).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  const cookies = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookies.isVisible()) await cookies.getByRole("button", { name: "رفض", exact: true }).click();
  await page.getByRole("button", { name: /^عميل تجربة الرفع،/ }).click();

  const size = 6 * 1024 * 1024;
  await page.locator('input[type="file"][accept*=".pdf"]').setInputFiles({ name: "الملف التعريفي.pdf", mimeType: "application/pdf", buffer: Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(size, 32)]) });
  const card = page.locator(".composer-attachment");
  await expect(card).toHaveCount(1);

  // Every label the send button shows, kept as it changes.
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { seenLabels: string[] }).seenLabels = seen;
    new MutationObserver(() => {
      const label = document.querySelector(".composer-attachment .btn.primary")?.textContent || "";
      if (seen[seen.length - 1] !== label) seen.push(label);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  // A slow phone upload: 1.5 MB a second.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 1.5 * 1024 * 1024 });

  const sent = page.waitForRequest((req) => req.method() === "POST" && /\/api\/conversations\/[^/]+\/messages$/.test(req.url()));
  await card.getByRole("button", { name: "إرسال المرفق", exact: true }).click();
  const post = await sent;
  expect(post.headers()["content-type"]).toMatch(/^multipart\/form-data/);
  const body = post.postDataBuffer();
  if (body) expect(body.length).toBeLessThan(size * 1.05);

  // The real route read the form and went on to WhatsApp's settings.
  await expect(page.getByText("Access Token مطلوب قبل إرسال الرسالة").first()).toBeVisible({ timeout: 60000 });
  await expect(card.getByRole("button", { name: "إرسال المرفق", exact: true })).toBeEnabled();
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  const seen = await page.evaluate(() => (window as unknown as { seenLabels: string[] }).seenLabels);
  console.log("labels", seen);
  const percents = seen.map((label) => /جارٍ الرفع (\d+)٪/.exec(label)?.[1]).filter(Boolean).map(Number);
  expect(percents.some((percent) => percent > 0 && percent < 100)).toBe(true);
  expect(seen).toContain("جارٍ الإرسال لواتساب...");
  expect(errors).toEqual([]);
});
