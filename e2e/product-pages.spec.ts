import { expect, test } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "linkly_consent", value: "rejected", url: baseURL! }]);
});

for (const [path, other, lang] of [["/features", "/en/features", "ar"], ["/en/features", "/features", "en"], ["/how-it-works", "/en/how-it-works", "ar"], ["/en/how-it-works", "/how-it-works", "en"]] as const) {
  test(`${path}: its own page, one H1, canonical, and the switch opens the same page in the other language`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://linklysa.io${path}`);
    await expect(page.locator("header").getByRole("link", { name: lang === "ar" ? "English" : "العربية" }).last()).toHaveAttribute("href", other);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
}

test("every item of the main menu opens its own page, and the home page links on to the full ones", async ({ page }) => {
  for (const base of ["", "/en"]) {
    await page.goto(base || "/");
    const menu = page.locator("#landing-navigation");
    for (const path of ["/features", "/how-it-works", "/solutions", "/pricing", "/blog", "/faq"]) await expect(menu.locator(`a[href="${base}${path}"]`)).toHaveCount(1);
    expect(await menu.locator('a[href*="#"]').count()).toBe(0);
    for (const [section, path] of [["#features", "/features"], ["#how", "/how-it-works"], ["#faq", "/faq"]]) await expect(page.locator(section).locator(`a[href="${base}${path}"]`)).toHaveCount(1);
  }
});

for (const [home, pricing, link] of [["/", "/pricing", "شف الباقات والأسعار"], ["/en", "/en/pricing", "See plans and pricing"]] as const) {
  test(`${home}: a short pricing summary leads to the plans on ${pricing}`, async ({ page }) => {
    await page.goto(home);
    const summary = page.locator("#pricing");
    // Three facts about the plans, then the two add-ons (#extras).
    await expect(summary.getByRole("heading", { level: 3 })).toHaveCount(5);
    await expect(summary.locator("#extras").getByRole("heading", { level: 3 })).toHaveCount(2);
    await expect(summary.getByRole("tab")).toHaveCount(0);
    await summary.getByRole("link", { name: link }).click();
    await expect(page).toHaveURL(new RegExp(`${pricing}$`));
    await expect(page.locator("#pricing").getByRole("tab").first()).toBeVisible();
    await expect(page.locator("#pricing")).toContainText("500");
  });
}
