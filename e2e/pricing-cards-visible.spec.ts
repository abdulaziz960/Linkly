import { expect, test } from "@playwright/test";

// The plan cards once waited for a scroll script to fade them in. A redesign dropped that script from the home page and
// every plan stayed invisible there, so the cards must be visible on their own, on every page that shows them.
for (const path of ["/", "/en", "/pricing", "/en/pricing"]) {
  test(`the plan cards on ${path} can be seen`, async ({ page }) => {
    await page.goto(path);
    const cards = page.locator("[data-plan-card]");
    await expect(cards.first()).toBeAttached();
    for (const card of await cards.all()) await expect(card).toHaveCSS("opacity", "1");
  });
}
