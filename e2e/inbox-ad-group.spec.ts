import { createHmac } from "node:crypto";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("a TikTok form lead shows its campaign, ad group and ad above the messages", async ({ page, request }) => {
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "browser-number-id" }, contacts: [{ wa_id: "966555000095", profile: { name: "عميل تيك توك" } }],
    messages: [{ id: "ad-group-1", from: "966555000095", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "مرحبا" } }]
  } }] }] });
  const response = await request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
  expect(response.ok()).toBe(true);
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  // What the server answers for a TikTok form lead (stored in tests/tiktok-leads.test.ts).
  await page.route(/\/api\/conversations\/[^/]+\/ad-source$/, (route) => route.fulfill({ json: { ok: true, data: {
    platform: "tiktok", adId: "إعلان الفيديو", headline: "حملة خام", adGroupName: "مجموعة الرياض", sourceUrl: "", thumbnailUrl: "", mediaType: "", hasClickId: false, fromForm: true, adIdIsFormId: false
  } } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  await page.getByRole("button", { name: /^عميل تيك توك/ }).click();
  await expect(page.getByText("الحملة: حملة خام")).toBeVisible();
  await expect(page.getByText("المجموعة الإعلانية: مجموعة الرياض")).toBeVisible();
  await expect(page.getByText("الإعلان: إعلان الفيديو", { exact: true })).toBeVisible();
  if (process.env.QUOTE_SHOTS_DIR) await page.screenshot({ path: join(process.env.QUOTE_SHOTS_DIR, "ad-group.png") });
});
