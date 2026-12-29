import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

test("the owner gives one team two supervisors", async ({ page }) => {
  test.setTimeout(120000);
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);

  const unique = Date.now().toString(36);
  const names = [`سالم ${unique}`, `نورة ${unique}`];
  const ids: string[] = [];
  for (const [index, name] of names.entries()) {
    const created = await page.request.post("/api/employees", { data: { name, email: `lead-${index}-${unique}@browser.test`, role: "مشرف" } });
    expect(created.ok(), await created.text()).toBe(true);
    const list = (await (await page.request.get("/api/employees")).json()).data as Array<{ id: string; name: string }>;
    ids.push(list.find((employee) => employee.name === name)!.id);
  }
  const team = `فريق ${unique}`;
  const saved = await page.request.post("/api/teams", { data: { name: team, lead: names[0], routing: "يدوي", memberIds: ids } });
  expect(saved.ok(), await saved.text()).toBe(true);
  const teamId = (await saved.json()).data.id as string;

  try {
    await page.goto("/dashboard?view=teams");
    const row = page.getByRole("row", { name: new RegExp(team) });
    await row.getByRole("button", { name: "تعديل" }).click();
    const leads = page.getByRole("dialog").getByRole("group", { name: "مشرفو الفريق" });
    await expect(leads.getByRole("checkbox", { name: names[0] })).toBeChecked();
    await leads.getByRole("checkbox", { name: names[1] }).check();
    if (process.env.QUOTE_SHOTS_DIR) await page.screenshot({ path: join(process.env.QUOTE_SHOTS_DIR, "team-leads.png") });
    await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
    await expect(row).toContainText(`${names[0]}، ${names[1]}`);

    // The mobile app only knows the first supervisor: saving there keeps the second.
    expect((await page.request.patch(`/api/teams/${teamId}`, { data: { name: team, lead: names[0], routing: "يدوي", memberIds: ids } })).ok()).toBe(true);
    const teams = (await (await page.request.get("/api/teams")).json()).data as Array<{ id: string; leads: string[] }>;
    expect(teams.find((entry) => entry.id === teamId)?.leads).toEqual(names);
    await page.reload();
    await expect(row).toContainText(names[1]);
    // On a phone the form fits the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await row.getByRole("button", { name: "تعديل" }).click();
    const body = page.locator(".account-modal-body");
    await expect(body).toBeVisible();
    expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.QUOTE_SHOTS_DIR) await page.screenshot({ path: join(process.env.QUOTE_SHOTS_DIR, "team-leads-mobile.png") });
  } finally {
    await page.request.delete(`/api/teams/${teamId}`);
    for (const id of ids) await page.request.delete(`/api/employees/${id}`, { data: {} });
  }
});
