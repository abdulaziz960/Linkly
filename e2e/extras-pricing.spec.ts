import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const shots = process.env.EXTRAS_SHOTS_DIR || "";
async function shot(page: Page, name: string) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/${name}.png`, animations: "disabled" });
}

async function signIn(page: Page, email: string) {
  await page.setViewportSize({ width: 1440, height: 950 });
  await skipPwaInstallPopup(page);
  await page.goto("/login");
  const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
  await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
  await expect(page).toHaveURL(/dashboard|linkly-admin007/);
}

test("a client at the limit is sent to the Linkly team, and an admin adds priced users to the next invoice", async ({ browser }) => {
  test.setTimeout(150000);
  const client = await (await browser.newContext()).newPage();
  const admin = await (await browser.newContext()).newPage();
  await signIn(client, "solo@browser.test");
  await signIn(admin, "admin@browser.test");

  // The package has one user, and the owner is that user.
  await client.goto("/dashboard?view=employees");
  const banner = client.getByTestId("employees-limit");
  await expect(banner.getByRole("link", { name: "تواصل معنا" })).toHaveAttribute("href", /wa\.me/);
  await shot(client, "client-users-banner");
  await client.getByRole("button", { name: /إضافة موظف/ }).first().click();
  const full = client.getByRole("dialog", { name: "زيادة عدد الموظفين" });
  await expect(full.getByRole("link", { name: "تواصل معنا" })).toHaveAttribute("href", /wa\.me/);
  await shot(client, "client-users-limit");

  await client.goto("/billing");
  const extras = client.getByTestId("billing-extras");
  await expect(extras).toContainText("150 ريال");
  await expect(extras.getByRole("link", { name: "تواصل معنا" })).toHaveAttribute("href", /wa\.me/);
  await extras.scrollIntoViewIfNeeded();
  await shot(client, "client-billing");

  await admin.goto("/linkly-admin007/clients/browser-solo-tenant?tab=users");
  await expect(admin.locator("#extra-users-price")).toHaveValue("150");
  await admin.locator("#extra-users").fill("2");
  await expect(admin.getByText(/الفاتورة القادمة.*499/)).toBeVisible();
  await admin.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(admin.getByText("تم حفظ المستخدمين الإضافيين")).toBeVisible();
  await admin.reload();
  await expect(admin.locator("#extra-users")).toHaveValue("2");
  await expect(admin.getByText("منهم 2 إضافيون فوق الباقة")).toBeVisible();
  await admin.locator("#extra-users").scrollIntoViewIfNeeded();
  await shot(admin, "admin-extra-users");

  // The seats are open at once.
  await client.goto("/dashboard?view=employees");
  const limit = client.waitForResponse(/\/api\/employees\/limit/);
  await client.getByRole("button", { name: /إضافة موظف/ }).first().click();
  await limit;
  await expect(banner).toHaveCount(0);
  await expect(client.getByRole("dialog", { name: "حفظ موظف" })).toBeVisible();
  await expect(full).toHaveCount(0);

  // Saving the last allowed employee keeps the confirmation on screen, and the message on top appears.
  const form = client.getByRole("dialog", { name: "حفظ موظف" });
  for (const n of [1, 2]) {
    if (n === 2) {
      await form.getByRole("button", { name: "إغلاق" }).click();
      await client.getByRole("button", { name: /إضافة موظف/ }).first().click();
    }
    await form.getByLabel("اسم الموظف").fill(`موظف تجربة ${n}`);
    await form.getByLabel("البريد الإلكتروني").fill(`extra-${n}@browser.test`);
    await form.getByRole("button", { name: "حفظ", exact: true }).click();
    await expect(form.locator(".form-success, .form-error").first()).toBeVisible();
  }
  await expect(banner).toBeVisible();
  await expect(form).toBeVisible();
  for (const employee of ((await (await client.request.get("/api/employees")).json()).data as Array<{ id: string; email: string }>).filter((row) => row.email.startsWith("extra-"))) {
    expect((await client.request.delete(`/api/employees/${employee.id}`, { headers: { origin: new URL(client.url()).origin } })).ok()).toBeTruthy();
  }

  // Put the shared test account back as it was.
  await admin.locator("#extra-users").fill("0");
  await admin.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(admin.getByText("تم حفظ المستخدمين الإضافيين")).toBeVisible();
});

test("the usual prices are set in the admin panel and shown on the website", async ({ browser }) => {
  test.setTimeout(120000);
  const admin = await (await browser.newContext()).newPage();
  const visitor = await (await browser.newContext()).newPage();
  await visitor.setViewportSize({ width: 1440, height: 950 });
  await signIn(admin, "admin@browser.test");
  const setPrice = async (user: string) => {
    await admin.goto("/linkly-admin007/plans");
    await admin.locator("#price-user").fill(user);
    await admin.getByRole("button", { name: "حفظ الأسعار" }).click();
    await expect(admin.getByText("تم حفظ أسعار الإضافات")).toBeVisible();
  };
  await setPrice("175");
  await shot(admin, "admin-prices");
  for (const path of ["/", "/pricing"]) {
    await visitor.goto(path);
    await expect(visitor.locator("#extras")).toContainText("175 ريال شهريًا");
    await expect(visitor.locator("#extras").getByRole("link")).toHaveCount(0);
  }
  await visitor.goto("/en");
  await expect(visitor.locator("#extras")).toContainText("175 SAR per month");
  await setPrice("150");

  await visitor.goto("/");
  const notice = visitor.getByRole("dialog", { name: "إشعار الكوكيز" });
  if (await notice.isVisible()) await notice.getByRole("button", { name: "رفض", exact: true }).click();
  const section = visitor.locator("#extras");
  await expect(section.getByText("150 ريال شهريًا")).toHaveCount(2);
  await section.scrollIntoViewIfNeeded();
  await shot(visitor, "home-extras");
  await visitor.setViewportSize({ width: 390, height: 844 });
  await section.scrollIntoViewIfNeeded();
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await shot(visitor, "home-extras-phone");
});
