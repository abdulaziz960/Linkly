import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** Automated browsers are not counted, so the visitor here introduces itself as a phone. */
async function visitor(browser: Browser, consent?: string, build = "Safari/604.1") {
  const context = await browser.newContext({ userAgent: IPHONE.replace("Safari/604.1", build), viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-linkly-country": "SA", "x-linkly-city": "Jeddah" } });
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
  if (consent) await context.addCookies([{ name: "linkly_consent", value: consent, url: "http://127.0.0.1:3217" }, { name: "linkly_consent", value: consent, url: "http://localhost:3217" }]);
  return context;
}

test("a visit to the website shows on the analytics page, on a computer and a phone", async ({ browser, page }) => {
  test.setTimeout(120000);
  const phone = await visitor(browser);
  const site = await phone.newPage();
  for (const path of ["/pricing", "/faq"]) {
    const counted = site.waitForResponse((response) => response.url().endsWith("/api/visit"));
    await site.goto(path);
    expect((await counted).status()).toBe(204);
  }
  await phone.close();

  const refused = await visitor(browser, "rejected");
  const quiet = await refused.newPage();
  let sent = 0;
  quiet.on("request", (request) => { if (request.url().endsWith("/api/visit")) sent += 1; });
  await quiet.goto("/contact", { waitUntil: "networkidle" });
  expect(sent).toBe(0);
  await refused.close();

  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("admin@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("link", { name: "التحليلات", exact: true }).click();
  await expect(page).toHaveURL(/\/linkly-admin007\/analytics/);

  const panel = (title: string) => page.locator(".va-panel").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(panel("الصفحات الأكثر زيارة").getByText("الأسعار", { exact: true })).toBeVisible();
  await expect(panel("الصفحات الأكثر زيارة").getByText("تواصل معنا")).toHaveCount(0);
  await expect(panel("المدن").getByText("جدة", { exact: true })).toBeVisible();
  await expect(panel("الأجهزة").getByText("جوال", { exact: true })).toBeVisible();

  // The live count refreshes by itself: another visitor arrives while the page is open. Two tabs are one visitor.
  const live = page.getByRole("region", { name: "الموجودون في الموقع الآن" });
  await expect(live.locator("strong")).toHaveText("1");
  const second = await visitor(browser, undefined, "Safari/604.2");
  for (const path of ["/", "/faq"]) {
    const tab = await second.newPage();
    const counted = tab.waitForResponse((response) => response.url().endsWith("/api/visit"));
    await tab.goto(path);
    await counted;
  }
  await expect(live.locator("strong")).toHaveText("2", { timeout: 25000 });
  await second.close();

  const shots = process.env.QUOTE_SHOTS_DIR;
  if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, "analytics-desktop.png"), fullPage: true }); }
  await page.getByRole("radio", { name: "اليوم", exact: true }).click();
  await expect(page).toHaveURL(/range=today/);
  await expect(page.getByRole("heading", { name: "الحركة خلال اليوم" })).toBeVisible();

  // One day, then a range: both apply to the whole page and survive in its address.
  const riyadhDay = (daysAgo: number) => new Date(Date.now() + 3 * 3600_000 - daysAgo * 86400_000).toISOString().slice(0, 10);
  await page.getByRole("radio", { name: "يوم محدد" }).click();
  await page.getByLabel("اليوم", { exact: true }).and(page.locator("input")).fill(riyadhDay(1));
  await page.getByRole("button", { name: "عرض", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`day=${riyadhDay(1)}`));
  await expect(page.getByText("لا توجد زيارات في هذه الفترة")).toBeVisible();
  await page.getByRole("radio", { name: "من – إلى" }).click();
  await page.getByLabel("من", { exact: true }).fill(riyadhDay(3));
  await page.getByLabel("إلى", { exact: true }).fill(riyadhDay(0));
  await page.getByRole("button", { name: "عرض", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`from=${riyadhDay(3)}&to=${riyadhDay(0)}`));
  await expect(panel("المدن").getByText("جدة", { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // Nothing hidden stretches the page: it ends where its content ends.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - Math.round(document.querySelector("main")!.getBoundingClientRect().height))).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: join(shots, "analytics-phone.png"), fullPage: true });
});
