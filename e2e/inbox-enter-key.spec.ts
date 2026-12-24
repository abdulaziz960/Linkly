import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

async function openChat(page: Page, wa: string, name: string) {
  const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
    metadata: { phone_number_id: "browser-number-id" }, contacts: [{ wa_id: wa, profile: { name } }],
    messages: [{ id: `enter-key-${wa}`, from: wa, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "مرحبا" } }]
  } }] }] });
  const inbound = await page.request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
  expect(inbound.ok()).toBe(true);
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  // What the dashboard asks to send, without sending it.
  const sent: string[] = [];
  await page.route(/\/api\/conversations\/[^/]+\/messages$/, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postData() || "");
    return route.fulfill({ status: 500, json: { ok: false, error: "test" } });
  });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  return { sent, box: page.locator(".composer textarea") };
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("Enter starts a new line and only the button sends", async ({ page }) => {
    const { sent, box } = await openChat(page, "966555000095", "عميل سطر الجوال");
    await box.fill("السطر الأول");
    const oneLine = (await box.boundingBox())!.height;
    await box.press("End");
    await box.press("Enter");
    await box.pressSequentially("السطر الثاني");
    await expect(box).toHaveValue("السطر الأول\nالسطر الثاني");
    expect((await box.boundingBox())!.height).toBeGreaterThan(oneLine);
    expect(sent).toHaveLength(0);
    const send = page.locator('.composer button[type="submit"]');
    // One paper plane: an older phone icon used to be drawn under the current one.
    expect(await send.evaluate((button) => [getComputedStyle(button, "::before").content, getComputedStyle(button, "::after").content])).toEqual(["none", '""']);
    await send.click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toContain("السطر الأول\\nالسطر الثاني");
  });
});

test("on a computer Enter sends and Shift+Enter starts a new line", async ({ page }) => {
  const { sent, box } = await openChat(page, "966555000096", "عميل سطر الكمبيوتر");
  await box.fill("السطر الأول");
  await box.press("End");
  await box.press("Shift+Enter");
  await box.pressSequentially("السطر الثاني");
  await expect(box).toHaveValue("السطر الأول\nالسطر الثاني");
  expect(sent).toHaveLength(0);
  await box.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toContain("السطر الأول\\nالسطر الثاني");
});
