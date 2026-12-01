import { expect, test } from "@playwright/test";

test("a visitor picks a business and carries it into signup", async ({ page }) => {
  await page.goto("/pricing");
  const picker = page.locator("#pricing").getByRole("group", { name: "نوع النشاط" });
  await expect(picker.getByRole("button", { name: "المطاعم والمحلات" })).toHaveAttribute("aria-pressed", "true");
  await picker.getByRole("button", { name: "العيادات" }).click();
  await expect(page.locator("#pricing")).toContainText("باقات العيادات");
  await expect(page).toHaveURL(/activity=clinic/);

  await page.locator("#pricing article").first().getByRole("link").click();
  await expect(page).toHaveURL(/\/signup\?plan=browser-plan.*activity=clinic/);
  await expect(page.locator(".journey-form .custom-select-trigger").first()).toContainText("عيادات وصحة");
});

test("a link opens a business's packages directly, in English too", async ({ page }) => {
  await page.goto("/en/pricing?activity=store");
  await expect(page.locator("#pricing")).toContainText("Plans for online stores");
  await expect(page.locator("#pricing").getByRole("button", { name: "Online stores" })).toHaveAttribute("aria-pressed", "true");
});
