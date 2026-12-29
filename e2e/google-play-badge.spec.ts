import { expect, test } from "@playwright/test";

const STORE = "https://play.google.com/store/apps/details?id=com.linklysa.app";

for (const [lang, home, other, name] of [
  ["ar", "/", "/pricing", "حمّل تطبيق لنكلي من Google Play"],
  ["en", "/en", "/en/pricing", "Get the Linkly app on Google Play"]
] as const) {
  test(`Google Play button opens the store listing (${lang})`, async ({ page }) => {
    await page.goto(home);
    const badges = page.getByRole("link", { name });
    await expect(badges).toHaveCount(2);
    for (const badge of await badges.all()) await expect(badge).toHaveAttribute("href", `${STORE}&hl=${lang}`);

    await page.goto(other);
    await expect(page.locator("footer").getByRole("link", { name })).toHaveAttribute("href", `${STORE}&hl=${lang}`);
  });
}
