import { createHmac } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("the leads stats rank the ads by the customers they brought", async ({ page, request }) => {
  test.setTimeout(120000);
  // Three customers from two click-to-WhatsApp ads, as Meta delivers them.
  const send = async (phone: string, name: string, adId: string, headline: string) => {
    const payload = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "browser-waba", changes: [{ field: "messages", value: {
      metadata: { phone_number_id: "browser-number-id" }, contacts: [{ wa_id: phone, profile: { name } }],
      messages: [{ id: `ad-stats-${phone}`, from: phone, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "مرحبا" }, referral: { source_type: "ad", source_id: adId, source_url: "https://fb.me/x", headline, ctwa_clid: `clid-${phone}` } }]
    } }] }] });
    const response = await request.post("/api/meta/webhook", { data: payload, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", "browser-test-meta-secret").update(payload).digest("hex")}` } });
    expect(response.ok()).toBe(true);
  };
  await send("966555000171", "عميل إعلان أول", "9001", "فيديو جولة الفيلا");
  await send("966555000172", "عميل إعلان ثان", "9001", "فيديو جولة الفيلا");
  await send("966555000173", "عميل إعلان ثالث", "9002", "فيديو الموقع");

  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  await page.goto("/dashboard?view=pipeline");
  await page.getByRole("tab", { name: "الإحصائيات" }).click();

  const section = page.getByRole("region", { name: "أفضل الإعلانات" });
  await section.getByRole("button", { name: "الإعلانات", exact: true }).click();
  const first = section.locator("tbody tr", { hasText: "فيديو جولة الفيلا" });
  const second = section.locator("tbody tr", { hasText: "فيديو الموقع" });
  await expect(first.locator("td").nth(2)).toHaveText("2");
  await expect(second.locator("td").nth(2)).toHaveText("1");
  const names = await section.locator("tbody tr b bdi").allTextContents();
  expect(names.indexOf("فيديو جولة الفيلا")).toBeLessThan(names.indexOf("فيديو الموقع"));

  await section.getByLabel("المنصة").selectOption("meta");
  await expect(first).toBeVisible();
  const shots = process.env.QUOTE_SHOTS_DIR;
  if (shots) {
    mkdirSync(shots, { recursive: true });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, "ad-stats-computer.png") });
  }
  // The daily chart: a day's numbers on pointing at it, and the same numbers as a table.
  await page.locator(".ls-day").last().hover();
  await expect(page.locator(".ls-tip")).toContainText("عملاء جدد");
  if (shots) await page.screenshot({ path: join(shots, "stats-top.png") });
  await page.getByRole("button", { name: "عرض كجدول" }).click();
  await expect(page.locator(".ls-days-table tbody tr")).toHaveCount(14);
  await page.getByRole("button", { name: "عرض كرسم" }).click();
  if (shots) {
    await page.setViewportSize({ width: 2560, height: 1500 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, "stats-wide.png") });
  }
  // Everything fits a phone's width.
  await page.setViewportSize({ width: 390, height: 844 });
  await section.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const box = (await section.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await section.locator("table").evaluate((table) => table.scrollWidth <= table.parentElement!.clientWidth)).toBe(true);
  if (shots) {
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, "ad-stats-phone.png") });
  }

  if (shots) {
    await page.locator(".ls-chart").scrollIntoViewIfNeeded();
    await page.locator(".ls-day").nth(3).click();
    await page.screenshot({ path: join(shots, "stats-phone-chart.png") });
  }

  // A period with no ads says so.
  await section.getByRole("button", { name: "تاريخ محدد" }).click();
  await section.getByLabel("من تاريخ").fill("2020-01-01");
  await section.getByLabel("إلى تاريخ").fill("2020-01-02");
  await expect(section.getByText("لا يوجد عملاء من الإعلانات في هذه الفترة.")).toBeVisible();
});
