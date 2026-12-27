import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("the drop-down lists open in Linkly's own style and work with the keyboard", async ({ page }) => {
  test.setTimeout(120000);
  const shots = process.env.QUOTE_SHOTS_DIR;
  if (shots) mkdirSync(shots, { recursive: true });
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: join(shots, `${name}.png`) }); } };
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  // A plain <select>: every ad platform is offered even before it has customers.
  await page.goto("/dashboard?view=pipeline");
  await page.getByRole("tab", { name: "الإحصائيات" }).click();
  const platform = page.getByRole("region", { name: "أفضل الإعلانات" }).getByLabel("المنصة");
  await expect(platform.locator("option")).toContainText(["كل المنصات", "تيك توك", "ميتا", "سناب شات", "قوقل"]);
  await platform.scrollIntoViewIfNeeded();
  await platform.click();
  await shot("dropdown-plain");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(platform).toHaveValue("tiktok");

  // The shared CustomSelect.
  await page.getByRole("tab", { name: "CRM", exact: true }).click();
  const trigger = page.locator(".pipeline-view .custom-select-trigger").first();
  const before = await trigger.innerText();
  await trigger.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { selected: true })).toBeFocused();
  await shot("dropdown-custom");
  const box = (await list.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  // Nothing on the page covers any of its options.
  expect(await list.evaluate((element) => [...element.querySelectorAll("button")].every((option) => {
    const at = option.getBoundingClientRect();
    return option.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2));
  }))).toBe(true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await trigger.innerText()).not.toBe(before);
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  await page.goto("/dashboard?view=conversations");
  const sort = page.locator(".inbox-sort select");
  await sort.click();
  await shot("dropdown-inbox");
  await page.keyboard.press("Escape");
});
