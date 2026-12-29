import { randomUUID } from "crypto";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { MEDIA_NAME_PATTERN } from "./cms-images";

/** Customers' logos shown on the home page, managed from the admin panel ("عملاؤنا"). */

export type CustomerLogo = { id: string; name: string; image: string; /** A white logo: the site shows it in a dark colour. */ dark: boolean; sortOrder: number; active: boolean };
export type CustomerLogoData = { name: string; image: string; dark: boolean; active: boolean };

export const CUSTOMER_LOGO_LIMITS = { name: 80, items: 60 };

function toRow(row: { id: string; name: string; image: string; dark: number; sortOrder: number; active: number }): CustomerLogo {
  return { id: row.id, name: row.name, image: row.image, dark: row.dark === 1, sortOrder: row.sortOrder, active: row.active === 1 };
}

const CACHE_MS = 30_000;
let cache: { at: number; items: CustomerLogo[] } | null = null;
export function clearCustomerLogosCache() { cache = null; }

/** The logos visitors see. Never throws: with a database problem the section is simply left out. */
export async function getCustomerLogos(): Promise<CustomerLogo[]> {
  try {
    if (!cache || Date.now() - cache.at > CACHE_MS) cache = { at: Date.now(), items: (await listCustomerLogos()).filter((item) => item.active) };
    return cache.items;
  } catch (error) {
    console.error("Customer logos read failed", error);
    return [];
  }
}

export async function listCustomerLogos(): Promise<CustomerLogo[]> {
  await ensureSchema();
  return (await prisma.customerLogo.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] })).map(toRow);
}

export function cleanCustomerLogo(input: Record<string, unknown>): { ok: true; data: CustomerLogoData } | { ok: false; error: string } {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, CUSTOMER_LOGO_LIMITS.name) : "";
  const image = typeof input.image === "string" ? input.image : "";
  if (!name) return { ok: false, error: "اكتب اسم العميل" };
  // Only images uploaded through the panel, so the home page never loads one from another site.
  if (!image.startsWith("/media/") || !MEDIA_NAME_PATTERN.test(image.slice("/media/".length))) return { ok: false, error: "ارفع شعار العميل" };
  return { ok: true, data: { name, image, dark: input.dark === true, active: input.active !== false } };
}

const toColumns = (data: CustomerLogoData) => ({ name: data.name, image: data.image, dark: data.dark ? 1 : 0, active: data.active ? 1 : 0 });

export async function createCustomerLogo(data: CustomerLogoData): Promise<CustomerLogo | null> {
  await ensureSchema();
  if ((await prisma.customerLogo.count()) >= CUSTOMER_LOGO_LIMITS.items) return null;
  const last = await prisma.customerLogo.aggregate({ _max: { sortOrder: true } });
  const now = new Date().toISOString();
  const row = await prisma.customerLogo.create({ data: { id: `logo-${randomUUID()}`, ...toColumns(data), sortOrder: (last._max.sortOrder ?? -1) + 1, createdAt: now, updatedAt: now } });
  clearCustomerLogosCache();
  return toRow(row);
}

export async function updateCustomerLogo(id: string, data: CustomerLogoData): Promise<CustomerLogo | null> {
  await ensureSchema();
  const updated = await prisma.customerLogo.updateMany({ where: { id }, data: { ...toColumns(data), updatedAt: new Date().toISOString() } });
  clearCustomerLogosCache();
  if (updated.count === 0) return null;
  const row = await prisma.customerLogo.findUnique({ where: { id } });
  return row ? toRow(row) : null;
}

export async function deleteCustomerLogo(id: string): Promise<boolean> {
  await ensureSchema();
  const result = await prisma.customerLogo.deleteMany({ where: { id } });
  clearCustomerLogosCache();
  return result.count > 0;
}

/** Saves a new order: `ids` listed first-to-last get sortOrder 0..n. */
export async function reorderCustomerLogos(ids: string[]): Promise<void> {
  await ensureSchema();
  const now = new Date().toISOString();
  await prisma.$transaction(Array.from(new Set(ids)).map((id, index) => prisma.customerLogo.updateMany({ where: { id }, data: { sortOrder: index, updatedAt: now } })));
  clearCustomerLogosCache();
}
