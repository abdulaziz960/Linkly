import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

async function inbound(request: APIRequestContext, wa: string, name: string, id: string) {
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "browser-number-id" }, contacts: [{ wa_id: wa, profile: { name } }],
    messages: [{ id, from: wa, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: `مرحبا ${name}` } }]
  } }] }] });
  const response = await request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
  expect(response.ok()).toBe(true);
}

test("a LinkedIn commenter's details show no phone and no lead status", async ({ page, request }) => {
  await inbound(request, "966555000093", "معلق لينكد", "linkedin-details-1");
  await inbound(request, "966555000094", "عميل واتس", "linkedin-details-2");
  await skipPwaInstallPopup(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  // The inbox as it would come with one of the two being a LinkedIn commenter.
  await page.route(/\/api\/conversations(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const change = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(change);
      if (!value || typeof value !== "object") return value;
      const item = value as Record<string, unknown>;
      if (item.customer === "معلق لينكد") return { ...item, channel: "linkedin", phone: "urn:li:person:Test123" };
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, change(entry)]));
    };
    return route.fulfill({ response, json: change(await response.json()) });
  });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  const side = page.locator(".inbox-side");
  await page.getByRole("button", { name: /^عميل واتس/ }).click();
  await expect(side.getByText("966555000094")).toBeVisible();
  await expect(side.locator("dt", { hasText: "الحالة" })).toBeVisible();

  await page.getByRole("button", { name: /^معلق لينكد/ }).click();
  await expect(side.getByText("معلق لينكد")).toBeVisible();
  await expect(side.locator("dt", { hasText: "المسؤول" })).toBeVisible();
  await expect(side.locator("dt", { hasText: /الجوال|الحالة/ })).toHaveCount(0);
  await expect(page.getByText("urn:li:person")).toHaveCount(0);
});
