import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { skipPwaInstallPopup } from "./support";

const DEFAULT = ["جديد", "مهتم", "مؤهل", "عرض سعر", "تم الحجز", "تم البيع", "غير مهتم"];

async function openStages(page: Page) {
  await page.goto("/dashboard?view=pipeline");
  await page.getByRole("tab", { name: "CRM", exact: true }).click();
  await page.getByRole("button", { name: "إدارة المراحل" }).click();
  const dialog = page.getByRole("dialog", { name: "إدارة المراحل" });
  await expect(dialog.locator("li")).toHaveCount(DEFAULT.length);
  return dialog;
}

for (const [device, viewport] of [["phone", { width: 390, height: 844 }], ["computer", { width: 1280, height: 900 }]] as const) {
  test.describe(device, () => {
    test.use({ viewport, hasTouch: device === "phone" });

    test(`the owner drags a stage to a new place on a ${device}, and it stays there`, async ({ page }) => {
      await skipPwaInstallPopup(page);
      await page.goto("/login");
      const cookieNotice = page.getByRole("dialog", { name: "إشعار الكوكيز" });
      if (await cookieNotice.isVisible()) await cookieNotice.getByRole("button", { name: "رفض", exact: true }).click();
      await page.locator('input[name="email"]').fill("owner@browser.test");
      await page.locator('input[name="password"]').fill("Browser-only-Password-927!");
      await page.getByRole("button", { name: "تسجيل الدخول", exact: true }).click();
      await expect(page).toHaveURL(/dashboard/);

      let dialog = await openStages(page);
      const names = () => dialog.locator("li b").allTextContents();
      expect(await names()).toEqual(DEFAULT);

      // "تم الحجز" up to the place of "مهتم".
      const handle = await dialog.getByRole("button", { name: "تغيير ترتيب تم الحجز" }).boundingBox();
      const target = await dialog.getByRole("button", { name: "تغيير ترتيب مهتم" }).boundingBox();
      if (!handle || !target) throw new Error("no handles");
      const x = handle.x + handle.width / 2;
      const from = handle.y + handle.height / 2;
      const to = target.y + target.height / 2;
      const shots = process.env.QUOTE_SHOTS_DIR;
      const saved = page.waitForResponse((response) => response.url().endsWith("/api/pipeline/stages") && response.request().method() === "PUT");
      if (device === "phone") {
        // Real touch events: the page must not scroll away from under the finger.
        const touch = await page.context().newCDPSession(page);
        const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: y === undefined ? [] : [{ x, y }] });
        await send("touchStart", from);
        for (let step = 1; step <= 10; step += 1) await send("touchMove", from + ((to - from) * step) / 10);
        if (shots) await page.screenshot({ path: join(shots, "stages-phone.png") });
        await send("touchEnd");
      } else {
        await page.mouse.move(x, from);
        await page.mouse.down();
        await page.mouse.move(x, to, { steps: 10 });
        if (shots) await page.screenshot({ path: join(shots, "stages-computer.png") });
        await page.mouse.up();
      }
      expect((await saved).status()).toBe(200);
      const moved = ["جديد", "تم الحجز", "مهتم", "مؤهل", "عرض سعر", "تم البيع", "غير مهتم"];
      await expect.poll(names).toEqual(moved);

      dialog = await openStages(page);
      await expect.poll(names).toEqual(moved);
      await dialog.getByRole("button", { name: "تم", exact: true }).click();
      // The board calls this stage "حجز وحدة".
      await expect(page.locator(".pipeline-column-head").nth(1)).toContainText("حجز وحدة");

      // Back with the keyboard, which also leaves the default order for the other specs.
      dialog = await openStages(page);
      await dialog.getByRole("button", { name: "تغيير ترتيب تم الحجز" }).focus();
      await page.keyboard.press("Space");
      for (let step = 0; step < 3; step += 1) {
        await page.waitForTimeout(300);
        await page.keyboard.press("ArrowDown");
      }
      await page.waitForTimeout(300);
      const restored = page.waitForResponse((response) => response.url().endsWith("/api/pipeline/stages") && response.request().method() === "PUT");
      await page.keyboard.press("Space");
      expect((await restored).status()).toBe(200);
      await expect.poll(names).toEqual(DEFAULT);
    });
  });
}
