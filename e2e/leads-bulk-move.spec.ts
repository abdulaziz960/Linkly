import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.QUOTE_SHOTS_DIR;

async function openLeads(page: Page, phonePrefix: string) {
  await skipPwaInstallPopup(page);
  await page.addInitScript(() => localStorage.setItem("linkly-analytics-consent", "rejected"));
  await page.goto("/login");
  await page.locator('input[name="email"]').fill("owner@browser.test");
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/);
  const unique = Date.now().toString(36);
  const leads: Array<{ id: string; name: string }> = [];
  for (const [index, word] of ["أول", "ثاني", "ثالث"].entries()) {
    const name = `ليد ${word} ${unique}`;
    const response = await page.request.post("/api/customers", { data: { name, phone: `${phonePrefix}${index}` } });
    expect(response.ok(), await response.text()).toBe(true);
    leads.push({ id: ((await response.json()) as { data: { id: string } }).data.id, name });
  }
  await page.goto("/dashboard?view=pipeline");
  await page.getByRole("tab", { name: "CRM", exact: true }).click();
  await expect(page.locator(".pipeline-card", { hasText: leads[0].name })).toBeVisible();
  return leads;
}

const column = (page: Page, name: string) => page.locator(".pipeline-column", { has: page.locator(".pipeline-column-head", { hasText: name }) });
const stagesOf = async (page: Page, ids: string[]) => Promise.all(ids.map(async (id) => ((await (await page.request.get(`/api/conversations/${id}/lead-status`)).json()) as { data: { status: string } }).data.status));

test("several leads are selected and moved to a stage together, by the bar and by dragging", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const leads = await openLeads(page, "055888110");
  const ids = leads.map((lead) => lead.id);
  const bar = page.getByRole("group", { name: "نقل العملاء المحددين" });
  await expect(bar).toHaveCount(0);

  // Two of the three, with the bar.
  await page.getByRole("checkbox", { name: `تحديد ${leads[0].name}` }).check();
  await page.getByRole("checkbox", { name: `تحديد ${leads[1].name}` }).check();
  await expect(bar).toContainText("2 محدد");
  await bar.getByLabel("نقل إلى مرحلة").selectOption("مؤهل");
  if (shots) await page.screenshot({ path: join(shots, "bulk-board.png") });
  await bar.getByRole("button", { name: "نقل", exact: true }).click();
  await expect(page.getByText("نقل 2 عميل إلى «مؤهل للشراء»؟")).toBeVisible();
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(page.getByText("نُقل 2 عميل إلى «مؤهل للشراء».")).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect(await stagesOf(page, ids)).toEqual(["مؤهل", "مؤهل", "جديد"]);
  await expect(column(page, "مؤهل للشراء").locator(".pipeline-card", { hasText: leads[0].name })).toBeVisible();

  // Dragging one selected card takes the others with it.
  await page.getByRole("checkbox", { name: `تحديد ${leads[0].name}` }).check();
  await page.getByRole("checkbox", { name: `تحديد ${leads[1].name}` }).check();
  // By name: the column can hold leads that other specs made.
  const dragged = page.locator(".pipeline-card", { hasText: leads[0].name }).locator(".pipeline-card-last");
  await dragged.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const card = await dragged.boundingBox();
  const target = await column(page, "مهتم بالمشروع").first().boundingBox();
  if (!card || !target) throw new Error("no boxes");
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, card.y + card.height / 2, { steps: 12 });
  if (shots) await page.screenshot({ path: join(shots, "bulk-drag.png") });
  await page.mouse.up();
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(page.getByText("نُقل 2 عميل إلى «مهتم بالمشروع».")).toBeVisible();
  expect(await stagesOf(page, ids)).toEqual(["مهتم", "مهتم", "جديد"]);

  // One that cannot be saved stays selected and is reported; refusing the question moves nothing.
  await page.getByRole("checkbox", { name: `تحديد ${leads[0].name}` }).check();
  await page.getByRole("checkbox", { name: `تحديد ${leads[1].name}` }).check();
  await bar.getByLabel("نقل إلى مرحلة").selectOption("عرض سعر");
  await bar.getByRole("button", { name: "نقل", exact: true }).click();
  await page.getByRole("button", { name: "إلغاء", exact: true }).click();
  expect(await stagesOf(page, ids)).toEqual(["مهتم", "مهتم", "جديد"]);
  await page.route(`**/api/conversations/${ids[1]}`, (route) => route.abort());
  await bar.getByRole("button", { name: "نقل", exact: true }).click();
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(page.getByText(/نُقل 1 من 2/)).toBeVisible();
  await expect(bar).toContainText("1 محدد");
  await expect(page.getByRole("checkbox", { name: `تحديد ${leads[1].name}` })).toBeChecked();
  expect(await stagesOf(page, ids)).toEqual(["عرض سعر", "مهتم", "جديد"]);
});

test("on a phone, all of a column and the rows of the table can be selected", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  const leads = await openLeads(page, "055888220");
  const bar = page.getByRole("group", { name: "نقل العملاء المحددين" });

  await page.getByRole("checkbox", { name: "تحديد كل عملاء استفسار جديد" }).check();
  for (const lead of leads) await expect(page.getByRole("checkbox", { name: `تحديد ${lead.name}` })).toBeChecked();
  if (shots) await page.screenshot({ path: join(shots, "bulk-phone.png") });
  await page.getByRole("checkbox", { name: "تحديد كل عملاء استفسار جديد" }).uncheck();
  await expect(bar).toHaveCount(0);

  await page.getByRole("button", { name: "جدول", exact: true }).click();
  for (const lead of leads) await page.getByRole("checkbox", { name: `تحديد ${lead.name}` }).check();
  await expect(bar).toContainText("3 محدد");
  if (shots) await page.screenshot({ path: join(shots, "bulk-phone-table.png") });
  await bar.getByLabel("نقل إلى مرحلة").selectOption("مهتم");
  await bar.getByRole("button", { name: "نقل", exact: true }).click();
  await page.getByRole("button", { name: "تأكيد", exact: true }).click();
  await expect(page.getByText("نُقل 3 عميل إلى «مهتم بالمشروع».")).toBeVisible();
  expect(await stagesOf(page, leads.map((lead) => lead.id))).toEqual(["مهتم", "مهتم", "مهتم"]);
});
