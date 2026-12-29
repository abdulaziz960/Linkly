import { expect, test } from "@playwright/test";

const STORE = "https://play.google.com/store/apps/details?id=com.linklysa.app";

for (const [lang, home, other, name] of [
  ["ar", "/", "/pricing", "حمّل تطبيق لنكلي من Google Play"],
  ["en", "/en", "/en/pricing", "Get the Linkly app on Google Play"]
] as const) {
  test(`Google Play button opens the store listing (${lang})`, async ({ page }) => {
    for (const path of [home, other]) {
      await page.goto(path);
      const badge = page.getByRole("link", { name });
      await expect(badge).toHaveCount(1);
      await expect(page.getByRole("contentinfo").getByRole("link", { name })).toHaveAttribute("href", `${STORE}&hl=${lang}`);
    }
  });
}
