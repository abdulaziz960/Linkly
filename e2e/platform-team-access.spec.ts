import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

async function signIn(page: Page, email: string) {
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/linkly-admin007/);
}

// A team member limited to content works in the admin panel and cannot enter Linkly's own conversations.
test("a content-only team member has no way into the company's workspace", async ({ page }) => {
  await signIn(page, "writer@browser.test");
  await page.goto("/linkly-admin007/blog");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator('a[href^="/dashboard"]')).toHaveCount(0);

  for (const address of ["/dashboard?view=inbox", "/dashboard?view=settings", "/billing"]) {
    await page.goto(address);
    await expect(page).toHaveURL(/linkly-admin007/);
  }
});

test("the full manager still opens the conversations from the admin panel", async ({ page }) => {
  await signIn(page, "admin@browser.test");
  await page.goto("/linkly-admin007/blog");
  await expect(page.locator('a[href="/dashboard?view=inbox"]').first()).toBeVisible();
  await page.goto("/dashboard?view=inbox");
  await expect(page).toHaveURL(/\/dashboard/);
});
