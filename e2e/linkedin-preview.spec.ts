import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

async function openChannels(page: Page, email: string) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  await page.getByRole("navigation").getByRole("button", { name: "الإعدادات والربط", exact: true }).click();
  return page.locator(".channel-connect-card", { hasText: /لينكد/ }).first();
}

test("LinkedIn can be connected from the reviewer account", async ({ page }) => {
  const card = await openChannels(page, "linkedin-reviewer@browser.test");
  await card.getByRole("button", { name: "ربط", exact: true }).click();
  // The button that starts LinkedIn's sign-in is right there, and it goes to the connect address.
  await page.route("**/api/linkedin/connect", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "linkedin sign-in" }));
  await page.getByRole("dialog").getByRole("button", { name: "ربط لينكد إن", exact: true }).click();
  await expect(page).toHaveURL(/\/api\/linkedin\/connect$/);
});

test("LinkedIn stays locked for every other account", async ({ page }) => {
  const card = await openChannels(page, "owner@browser.test");
  await expect(card.getByRole("button", { name: "قريباً" })).toBeDisabled();
});

test("with several LinkedIn Pages the owner chooses which one is connected", async ({ page }) => {
  let sent = "";
  await page.route("**/api/linkedin/pages", async (route) => {
    if (route.request().method() === "POST") {
      sent = route.request().postData() || "";
      await route.fulfill({ json: { ok: true, data: { id: "22", name: "Linkly" } } });
      return;
    }
    await route.fulfill({ json: { ok: true, data: { pages: [{ id: "11", name: "Rafad" }, { id: "22", name: "Linkly" }], selectedId: "" } } });
  });
  await openChannels(page, "linkedin-reviewer@browser.test");
  // Where LinkedIn's consent screen sends the owner back to.
  await page.goto("/dashboard?view=settings&channel=linkedin&linkedin=pending");
  const dialog = page.getByRole("dialog");
  const choose = dialog.getByRole("button", { name: "اعتماد الصفحة", exact: true });
  await expect(choose).toBeDisabled();
  await dialog.getByLabel("صفحة لينكد إن المربوطة").selectOption({ label: "Linkly" });
  await page.screenshot({ path: "test-results/linkedin-page-picker.png" });
  await choose.click();
  await expect.poll(() => sent).toBe('{"pageId":"22"}');
});
