import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-customer-logos.db");
const image = "/media/acme-1a2b3c4d.webp";

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const path = `${testDbPath}${suffix}`;
    if (existsSync(path)) unlinkSync(path);
  }
});

describe("customers' logos managed from the admin panel", () => {
  it("shows visitors the active logos in the saved order", async () => {
    const { createCustomerLogo, updateCustomerLogo, deleteCustomerLogo, reorderCustomerLogos, getCustomerLogos, listCustomerLogos } = await import("../lib/customer-logos");
    expect(await getCustomerLogos()).toEqual([]);
    const [a, b, c] = [
      await createCustomerLogo({ name: "A", image, dark: false, active: true }),
      await createCustomerLogo({ name: "B", image, dark: true, active: true }),
      await createCustomerLogo({ name: "C", image, dark: false, active: true })
    ];
    await reorderCustomerLogos([c!.id, a!.id, b!.id]);
    expect((await getCustomerLogos()).map((logo) => [logo.name, logo.dark])).toEqual([["C", false], ["A", false], ["B", true]]);
    await updateCustomerLogo(a!.id, { name: "A", image, dark: false, active: false });
    expect(await deleteCustomerLogo(c!.id)).toBe(true);
    expect((await getCustomerLogos()).map((logo) => logo.name)).toEqual(["B"]);
    expect(await listCustomerLogos()).toHaveLength(2);
  });

  it("needs a name and an image uploaded through the panel", async () => {
    const { cleanCustomerLogo } = await import("../lib/customer-logos");
    expect(cleanCustomerLogo({ name: " ", image }).ok).toBe(false);
    for (const bad of ["", "https://example.com/logo.png", "/media/../x.webp", "javascript:alert(1)"]) expect(cleanCustomerLogo({ name: "A", image: bad }).ok).toBe(false);
    expect(cleanCustomerLogo({ name: " A ", image })).toEqual({ ok: true, data: { name: "A", image, dark: false, active: true } });
  });

  it("cuts the empty margins of an uploaded logo, and only of a logo", async () => {
    const { saveUploadedImage } = await import("../lib/cms-images");
    const mark = await sharp({ create: { width: 200, height: 80, channels: 4, background: "#ff0000" } }).png().toBuffer();
    const data = await sharp({ create: { width: 800, height: 800, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: mark, left: 300, top: 360 }]).png().toBuffer();
    expect(await saveUploadedImage({ data, mime: "image/png", filename: "logo.png", logo: true })).toMatchObject({ ok: true, width: 200, height: 80 });
    expect(await saveUploadedImage({ data, mime: "image/png", filename: "photo.png" })).toMatchObject({ ok: true, width: 800, height: 800 });
    // One plain colour: nothing to cut around, still saved.
    expect(await saveUploadedImage({ data: mark, mime: "image/png", filename: "plain.png", logo: true })).toMatchObject({ ok: true });
    expect(await saveUploadedImage({ data: Buffer.from("not an image"), mime: "image/png", filename: "x.png", logo: true })).toMatchObject({ ok: false });
  });
});
