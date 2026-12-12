import { getOrderTables, recordOrderTable } from "./catalog-tables";
import { getOrderArrivals } from "./catalog-arrival";
import { assertWithinPlanLimit } from "./plan-access-server";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { getOrderDiscounts, recordOrderDiscount, releaseOrderDiscount } from "./catalog-discounts";
import { getOrderTracking, type OrderTracking } from "./order-tracking";
import { getOrderShipping, recordOrderShipping, type OrderShipping } from "./catalog-shipping";
import { getOrderPickup, type OrderPickup } from "./catalog-pickup";
import { getOrderPrep } from "./catalog-prep";
import { getProductNamesEn } from "./catalog-product-names";
import { removeProductImages } from "./catalog-product-image";
import { getOrderBranches, getUnavailableAtBranch, restockBranch } from "./catalog-branches";
import type { OptionDetail } from "./catalog-options";
import { prisma } from "./prisma";
import { ensureSchema } from "./database";
import { decryptSecret, encryptSecret } from "./secret-storage";

export type ProductSource = "manual" | "api" | "feed";

export type CatalogProduct = {
  id: string;
  externalId: string;
  source: ProductSource;
  name: string;
  description: string;
  price: number;
  currency: string;
  imageUrl: string;
  productUrl: string;
  category: string;
  sku: string;
  stock: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProductInput = {
  externalId?: unknown;
  name?: unknown;
  description?: unknown;
  price?: unknown;
  currency?: unknown;
  imageUrl?: unknown;
  productUrl?: unknown;
  category?: unknown;
  sku?: unknown;
  stock?: unknown;
  active?: unknown;
};

export type CleanProductInput = {
  externalId: string;
  name: string;
  description: string;
  price: number;
  currency: string;
  imageUrl: string;
  productUrl: string;
  category: string;
  sku: string;
  stock: number;
  active: boolean;
};

export const ORDER_STATUSES = ["new", "awaiting_payment", "paid", "cancelled", "fulfilled"] as const;
export type OrderStatus = typeof ORDER_STATUSES[number];

export type CatalogOrderRow = {
  /** Set for a dine-in order placed by scanning a table's QR. */
  tableNumber?: number;
  /** When a curbside customer said they are outside. */
  arrivedAt?: string;
  id: string;
  conversationId: string;
  customerName: string;
  customerPhone: string;
  productId: string;
  productName: string;
  unitPrice: number;
  quantity: number;
  total: number;
  currency: string;
  status: OrderStatus;
  paymentUrl: string;
  createdAt: string;
  updatedAt: string;
  /** The products of an order placed from the chat cart (absent for an order bought from a single product). */
  items?: OrderItem[];
  /** The discount code the order was placed with, and what it took off (the total is already after it). */
  discount?: { code: string; amount: number };
  /** Where the order goes and the delivery fee (already in the total). */
  shipping?: OrderShipping;
  /** The shipment the staff entered (absent until they do). */
  tracking?: OrderTracking;
  /** Pickup instead of delivery: from the store or the car (with its plate). */
  pickup?: OrderPickup;
  /** The branch the customer chose at checkout (its stock was used). */
  branchName?: string;
  /** Minutes the order takes to prepare, as told to the customer. */
  prepMinutes?: number;
};

export type OrderItem = { productId: string; productName: string; unitPrice: number; quantity: number; /** The options chosen on this line (size, extras), apart from the product name. */ options?: OptionDetail[]; /** The product's English name, when the merchant gave one. */ productNameEn?: string };

const MAX_NAME = 120;
const MAX_DESCRIPTION = 2000;
const MAX_URL = 2000;
const MAX_SHORT = 80;
const MAX_PRICE = 10_000_000;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isHttpUrl(value: string, httpsOnly: boolean): boolean {
  try {
    const url = new URL(value);
    return httpsOnly ? url.protocol === "https:" : url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Parses a price the way merchants/feeds actually write it ("199", "199.00",
 * "199.00 SAR", "1,299.50", "١٢٩٫٥٠"). Returns null when no number is found.
 */
export function parsePrice(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const normalized = value
    .replace(/[٠-٩]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
  const match = normalized.match(/\d[\d,]*(?:\.\d+)?|\.\d+/);
  if (!match) return null;
  const parsed = Number(match[0].replace(/,/g, ""));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * The single validation/normalisation gate for a product coming from the
 * dashboard form, the public API, or a feed. Returns an error message
 * (never throws) so callers can report per-row problems without aborting a
 * whole batch.
 */
export function cleanProductInput(raw: ProductInput): { ok: true; data: CleanProductInput } | { ok: false; error: string } {
  const name = text(raw.name, MAX_NAME);
  if (!name) return { ok: false, error: "اسم المنتج مطلوب" };

  const price = parsePrice(raw.price);
  if (price === null) return { ok: false, error: "السعر غير صالح" };
  if (price > MAX_PRICE) return { ok: false, error: "السعر مرتفع جدًا" };

  const imageUrl = text(raw.imageUrl, MAX_URL);
  if (imageUrl && !isHttpUrl(imageUrl, true) && !(isHttpUrl(imageUrl, false) && imageUrl.includes("/api/catalog/product-image/"))) return { ok: false, error: "رابط الصورة يجب أن يبدأ بـ https" };

  const productUrl = text(raw.productUrl, MAX_URL);
  if (productUrl && !isHttpUrl(productUrl, false)) return { ok: false, error: "رابط المنتج غير صالح" };

  let stock = -1;
  if (raw.stock !== undefined && raw.stock !== null && raw.stock !== "") {
    const parsed = Number(raw.stock);
    if (!Number.isInteger(parsed) || parsed < -1 || parsed > 10_000_000) return { ok: false, error: "المخزون غير صالح" };
    stock = parsed;
  }

  return {
    ok: true,
    data: {
      externalId: text(raw.externalId, MAX_SHORT * 2),
      name,
      description: text(raw.description, MAX_DESCRIPTION),
      price: Math.round(price * 100) / 100,
      currency: "SAR",
      imageUrl,
      productUrl,
      category: text(raw.category, MAX_SHORT),
      sku: text(raw.sku, MAX_SHORT),
      stock,
      active: raw.active === undefined ? true : raw.active === true || raw.active === 1 || raw.active === "1" || raw.active === "true"
    }
  };
}

type ProductRow = {
  id: string; externalId: string; source: string; name: string; description: string; price: number; currency: string;
  imageUrl: string; productUrl: string; category: string; sku: string; stock: number; active: number; createdAt: string; updatedAt: string;
};

function toProduct(row: ProductRow): CatalogProduct {
  return {
    id: row.id,
    externalId: row.externalId,
    source: (row.source === "api" || row.source === "feed" ? row.source : "manual") as ProductSource,
    name: row.name,
    description: row.description,
    price: row.price,
    currency: row.currency,
    imageUrl: row.imageUrl,
    productUrl: row.productUrl,
    category: row.category,
    sku: row.sku,
    stock: row.stock,
    active: row.active === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

/** A product can be offered in chat when it's active and not tracked-out-of-stock. */
export function isProductAvailable(product: Pick<CatalogProduct, "active" | "stock">): boolean {
  return product.active && product.stock !== 0;
}

export function formatPrice(price: number, currency = "SAR"): string {
  const amount = Number.isInteger(price) ? String(price) : price.toFixed(2);
  return currency === "SAR" ? `${amount} ر.س` : `${amount} ${currency}`;
}

export async function listProducts(tenantId: string, options: { activeOnly?: boolean; limit?: number; cursor?: string } = {}) {
  await ensureSchema();
  const limit = Math.min(500, Math.max(1, options.limit ?? 200));
  const rows = await prisma.product.findMany({
    where: { tenantId, ...(options.activeOnly ? { active: 1 } : {}) },
    orderBy: { id: "asc" },
    take: limit,
    ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {})
  });
  return { items: rows.map(toProduct), nextCursor: rows.length === limit ? rows[rows.length - 1].id : null };
}

/** Newest-first view used by the dashboard list. */
export async function listProductsForDashboard(tenantId: string) {
  await ensureSchema();
  const rows = await prisma.product.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" }, take: 1000 });
  return rows.map(toProduct);
}

/** The products the bot offers: active, in stock, newest-first, one WhatsApp list's worth. */
/** `category`: undefined/"*" = all, "other" = products without a category, otherwise the category name. */
export async function listBotProducts(tenantId: string, limit = 10, category?: string, branchId?: string): Promise<CatalogProduct[]> {
  await ensureSchema();
  // With a branch chosen its stock decides (a product switched off there is left out) and the product's own stock is not used.
  const off = branchId ? await getUnavailableAtBranch(tenantId, branchId) : [];
  const rows = await prisma.product.findMany({
    where: { tenantId, active: 1, ...(branchId ? (off.length ? { NOT: { id: { in: off } } } : {}) : { NOT: { stock: 0 } }), ...(category && category !== "*" ? { category: category === "other" ? "" : category } : {}) },
    orderBy: { createdAt: "desc" },
    take: limit
  });
  return rows.map(toProduct);
}

/** The categories of the products the bot can show, with how many each holds ("" is the uncategorised group). */
export async function listBotCategories(tenantId: string, branchId?: string): Promise<Array<{ name: string; count: number }>> {
  await ensureSchema();
  const off = branchId ? await getUnavailableAtBranch(tenantId, branchId) : [];
  const groups = await prisma.product.groupBy({ by: ["category"], where: { tenantId, active: 1, ...(branchId ? (off.length ? { NOT: { id: { in: off } } } : {}) : { NOT: { stock: 0 } }) }, _count: { _all: true } });
  return groups.map((group) => ({ name: group.category, count: group._count._all })).sort((a, b) => b.count - a.count);
}

export async function getProduct(tenantId: string, id: string): Promise<CatalogProduct | null> {
  await ensureSchema();
  const row = await prisma.product.findFirst({ where: { tenantId, id } });
  return row ? toProduct(row) : null;
}

export async function createProduct(tenantId: string, data: CleanProductInput, source: ProductSource = "manual"): Promise<CatalogProduct> {
  await ensureSchema();
  // Throws PlanLimitError when the plan's product cap is reached (manual, API and feed creation all pass through here).
  await assertWithinPlanLimit(tenantId, "products");
  const now = new Date().toISOString();
  const row = await prisma.product.create({
    data: {
      id: `prod-${randomUUID()}`,
      tenantId,
      externalId: data.externalId,
      source,
      name: data.name,
      description: data.description,
      price: data.price,
      currency: data.currency,
      imageUrl: data.imageUrl,
      productUrl: data.productUrl,
      category: data.category,
      sku: data.sku,
      stock: data.stock,
      active: data.active ? 1 : 0,
      createdAt: now,
      updatedAt: now
    }
  });
  return toProduct(row);
}

export async function updateProduct(tenantId: string, id: string, data: CleanProductInput): Promise<CatalogProduct | null> {
  await ensureSchema();
  const existing = await prisma.product.findFirst({ where: { tenantId, id } });
  if (!existing) return null;
  const row = await prisma.product.update({
    where: { id },
    data: {
      name: data.name,
      description: data.description,
      price: data.price,
      imageUrl: data.imageUrl,
      productUrl: data.productUrl,
      category: data.category,
      sku: data.sku,
      stock: data.stock,
      active: data.active ? 1 : 0,
      updatedAt: new Date().toISOString()
    }
  });
  return toProduct(row);
}

export async function setProductActive(tenantId: string, id: string, active: boolean): Promise<boolean> {
  await ensureSchema();
  const result = await prisma.product.updateMany({ where: { tenantId, id }, data: { active: active ? 1 : 0, updatedAt: new Date().toISOString() } });
  return result.count > 0;
}

export async function deleteProduct(tenantId: string, idOrExternalId: string): Promise<boolean> {
  await ensureSchema();
  const row = await prisma.product.findFirst({
    where: { tenantId, OR: [{ id: idOrExternalId }, { externalId: idOrExternalId }] },
    select: { id: true }
  });
  if (!row) return false;
  await prisma.product.delete({ where: { id: row.id } });
  await removeProductImages(tenantId, [row.id]).catch(() => undefined);
  return true;
}

/** Deletes the given products (tenant-scoped; ids that aren't this tenant's are ignored). Returns how many were removed. */
export async function deleteProducts(tenantId: string, ids: string[]): Promise<number> {
  await ensureSchema();
  const unique = Array.from(new Set(ids.filter((id) => typeof id === "string" && id)));
  if (!unique.length) return 0;
  const result = await prisma.product.deleteMany({ where: { tenantId, id: { in: unique } } });
  await removeProductImages(tenantId, unique).catch(() => undefined);
  return result.count;
}

/** Deletes every product of the workspace. Past orders keep their own copy of the product name/price. */
export async function deleteAllProducts(tenantId: string): Promise<number> {
  await ensureSchema();
  const result = await prisma.product.deleteMany({ where: { tenantId } });
  await removeProductImages(tenantId).catch(() => undefined);
  return result.count;
}

/**
 * Creates or updates the product with this externalId (tenant-scoped).
 * Used by the public API and the feed sync so re-sending the same product
 * updates it instead of duplicating it. A product hidden by hand in the
 * dashboard stays hidden only until the source says otherwise - `active`
 * always follows the incoming data, matching how the source treats it.
 */
export async function upsertProductByExternalId(
  tenantId: string,
  source: ProductSource,
  data: CleanProductInput
): Promise<{ product: CatalogProduct; created: boolean }> {
  await ensureSchema();
  const existing = data.externalId
    ? await prisma.product.findFirst({ where: { tenantId, externalId: data.externalId } })
    : null;

  if (!existing) {
    return { product: await createProduct(tenantId, data, source), created: true };
  }

  const row = await prisma.product.update({
    where: { id: existing.id },
    data: {
      name: data.name,
      description: data.description,
      price: data.price,
      imageUrl: data.imageUrl,
      productUrl: data.productUrl,
      category: data.category,
      sku: data.sku,
      stock: data.stock,
      active: data.active ? 1 : 0,
      source,
      updatedAt: new Date().toISOString()
    }
  });
  return { product: toProduct(row), created: false };
}

// ---- Settings (payment toggle, gateway key, feed) ----

export type PublicCatalogSettings = {
  paymentEnabled: boolean;
  gatewayProvider: string;
  hasGatewayKey: boolean;
  gatewayKeyMode: "live" | "test" | "";
  feedUrl: string;
  feedIntervalMinutes: number;
  feedLastSyncedAt: string;
  feedLastStatus: string;
  feedLastMessage: string;
};

export async function getPublicCatalogSettings(tenantId: string): Promise<PublicCatalogSettings> {
  await ensureSchema();
  const row = await prisma.catalogSetting.findUnique({ where: { tenantId } });
  let mode: "live" | "test" | "" = "";
  if (row?.gatewaySecretKey) {
    try {
      const key = decryptSecret(row.gatewaySecretKey);
      mode = key.startsWith("sk_live_") ? "live" : "test";
    } catch {
      mode = "";
    }
  }
  return {
    paymentEnabled: row?.paymentEnabled === 1,
    gatewayProvider: row?.gatewayProvider || "moyasar",
    hasGatewayKey: Boolean(row?.gatewaySecretKey),
    gatewayKeyMode: mode,
    feedUrl: row?.feedUrl || "",
    feedIntervalMinutes: row?.feedIntervalMinutes || 360,
    feedLastSyncedAt: row?.feedLastSyncedAt || "",
    feedLastStatus: row?.feedLastStatus || "",
    feedLastMessage: row?.feedLastMessage || ""
  };
}

/** Server-only: the decrypted merchant gateway key, or "" when payment isn't usable. */
export async function getMerchantGatewayKey(tenantId: string): Promise<string> {
  await ensureSchema();
  const row = await prisma.catalogSetting.findUnique({ where: { tenantId } });
  if (!row || row.paymentEnabled !== 1 || !row.gatewaySecretKey) return "";
  try {
    return decryptSecret(row.gatewaySecretKey);
  } catch {
    return "";
  }
}

/** Server-only: the decrypted key regardless of the payment toggle (webhook re-verification). */
export async function getMerchantGatewayKeyForVerification(tenantId: string): Promise<string> {
  await ensureSchema();
  const row = await prisma.catalogSetting.findUnique({ where: { tenantId } });
  if (!row?.gatewaySecretKey) return "";
  try {
    return decryptSecret(row.gatewaySecretKey);
  } catch {
    return "";
  }
}

export const GATEWAY_KEY_PATTERN = /^sk_(live|test)_[A-Za-z0-9]{16,200}$/;

export async function saveCatalogSettings(
  tenantId: string,
  patch: { paymentEnabled?: boolean; gatewaySecretKey?: string; clearGatewayKey?: boolean; feedUrl?: string; feedIntervalMinutes?: number }
) {
  await ensureSchema();
  const existing = await prisma.catalogSetting.findUnique({ where: { tenantId } });
  const now = new Date().toISOString();

  const data: {
    paymentEnabled?: number;
    gatewaySecretKey?: string;
    feedUrl?: string;
    feedIntervalMinutes?: number;
  } = {};
  if (patch.paymentEnabled !== undefined) data.paymentEnabled = patch.paymentEnabled ? 1 : 0;
  if (patch.clearGatewayKey) data.gatewaySecretKey = "";
  else if (patch.gatewaySecretKey) data.gatewaySecretKey = encryptSecret(patch.gatewaySecretKey);
  if (patch.feedUrl !== undefined) data.feedUrl = patch.feedUrl;
  if (patch.feedIntervalMinutes !== undefined) data.feedIntervalMinutes = patch.feedIntervalMinutes;

  // Payment can never be "on" without a key to take it with.
  const effectiveKey = data.gatewaySecretKey !== undefined ? data.gatewaySecretKey : existing?.gatewaySecretKey || "";
  const effectivePayment = data.paymentEnabled !== undefined ? data.paymentEnabled : existing?.paymentEnabled || 0;
  if (!effectiveKey && effectivePayment === 1) data.paymentEnabled = 0;

  await prisma.catalogSetting.upsert({
    where: { tenantId },
    update: { ...data, updatedAt: now },
    create: { tenantId, ...data, updatedAt: now }
  });
}

// ---- Orders ----

function toOrder(row: {
  id: string; conversationId: string; customerName: string; customerPhone: string; productId: string; productName: string;
  unitPrice: number; quantity: number; total: number; currency: string; status: string; paymentUrl: string; createdAt: string; updatedAt: string;
}): CatalogOrderRow {
  return {
    id: row.id,
    conversationId: row.conversationId,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    productId: row.productId,
    productName: row.productName,
    unitPrice: row.unitPrice,
    quantity: row.quantity,
    total: row.total,
    currency: row.currency,
    status: (ORDER_STATUSES as readonly string[]).includes(row.status) ? (row.status as OrderStatus) : "new",
    paymentUrl: row.paymentUrl,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

export async function createOrder(input: {
  tenantId: string;
  conversationId: string;
  customerName: string;
  customerPhone: string;
  product: CatalogProduct;
  quantity?: number;
  status: OrderStatus;
}): Promise<CatalogOrderRow> {
  await ensureSchema();
  const quantity = Math.max(1, Math.floor(input.quantity ?? 1));
  const now = new Date().toISOString();
  const row = await prisma.catalogOrder.create({
    data: {
      id: `ord-${randomUUID()}`,
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      customerName: input.customerName.slice(0, 120),
      customerPhone: input.customerPhone.slice(0, 40),
      productId: input.product.id,
      productName: input.product.name,
      unitPrice: input.product.price,
      quantity,
      total: Math.round(input.product.price * quantity * 100) / 100,
      currency: input.product.currency,
      status: input.status,
      createdAt: now,
      updatedAt: now
    }
  });
  await recordOrderTable(row.id, input.conversationId);
  return toOrder(row);
}

/** The workspace's orders, newest first: the latest `limit`, or every order created within `range` (ISO timestamps, `to` excluded). */
export async function listOrders(tenantId: string, limit = 200, range?: { from: string; to: string }): Promise<CatalogOrderRow[]> {
  await ensureSchema();
  const rows = await prisma.catalogOrder.findMany({ where: { tenantId, ...(range ? { createdAt: { gte: range.from, lt: range.to } } : {}) }, orderBy: { createdAt: "desc" }, take: limit });
  const ids = rows.map((row) => row.id);
  const [items, discounts, shipping, tracking, pickup, prep, branches] = await Promise.all([getOrderItems(ids), getOrderDiscounts(ids), getOrderShipping(ids), getOrderTracking(ids), getOrderPickup(ids), getOrderPrep(ids), getOrderBranches(ids)]);
  const namesEn = await getProductNamesEn(tenantId, [...items.values()].flat().map((item) => item.productId));
  const tables = await getOrderTables(ids);
  const arrivals = await getOrderArrivals(ids);
  return rows.map((row) => ({
    ...toOrder(row),
    ...(shipping.has(row.id) ? { shipping: shipping.get(row.id) } : {}),
    ...(pickup.has(row.id) ? { pickup: pickup.get(row.id) } : {}),
    ...(prep.has(row.id) ? { prepMinutes: prep.get(row.id) } : {}),
    ...(tables.has(row.id) ? { tableNumber: tables.get(row.id) } : {}),
    ...(arrivals.has(row.id) ? { arrivedAt: arrivals.get(row.id) } : {}),
    ...(branches.has(row.id) ? { branchName: branches.get(row.id)!.name } : {}),
    ...(tracking.has(row.id) ? { tracking: tracking.get(row.id) } : {}),
    ...(items.has(row.id) ? { items: items.get(row.id)!.map((item) => (namesEn.get(item.productId) ? { ...item, productNameEn: namesEn.get(item.productId) } : item)) } : {}),
    ...(discounts.has(row.id) ? { discount: { code: discounts.get(row.id)!.code, amount: discounts.get(row.id)!.amount } } : {})
  }));
}

type ItemRow = { order_id: string; product_id: string; product_name: string; unit_price: number; quantity: number | bigint; line_no: number | bigint };

/** The lines of the orders that were placed from the chat cart, by order id (orders without lines are absent). */
export async function getOrderItems(orderIds: string[]): Promise<Map<string, OrderItem[]>> {
  const result = new Map<string, OrderItem[]>();
  if (!orderIds.length) return result;
  await ensureSchema();
  for (let start = 0; start < orderIds.length; start += 200) {
    const batch = orderIds.slice(start, start + 200);
    const optionRows = await prisma.$queryRaw<Array<{ order_id: string; line_no: number | bigint; options_json: string }>>`SELECT order_id, line_no, options_json FROM catalog_order_item_options WHERE order_id IN (${Prisma.join(batch)})`;
    const optionsByLine = new Map<string, OptionDetail[]>();
    for (const row of optionRows) {
      try {
        const parsed = JSON.parse(row.options_json) as OptionDetail[];
        if (Array.isArray(parsed)) optionsByLine.set(`${row.order_id}#${Number(row.line_no)}`, parsed);
      } catch {
        // A damaged record just shows no options.
      }
    }
    const rows = await prisma.$queryRaw<ItemRow[]>`SELECT order_id, product_id, product_name, unit_price, quantity, line_no FROM catalog_order_items WHERE order_id IN (${Prisma.join(batch)}) ORDER BY order_id, line_no`;
    for (const row of rows) {
      const list = result.get(row.order_id) ?? [];
      const options = optionsByLine.get(`${row.order_id}#${Number(row.line_no)}`);
      list.push({ productId: row.product_id, productName: row.product_name, unitPrice: Number(row.unit_price), quantity: Number(row.quantity), ...(options?.length ? { options } : {}) });
      result.set(row.order_id, list);
    }
  }
  return result;
}

/**
 * An order placed from the chat cart: one order (one payment) holding every line. The row shows the whole
 * (names joined, total units, total price) and the lines live in catalog_order_items.
 */
export async function createCartOrder(input: {
  tenantId: string;
  conversationId: string;
  customerName: string;
  customerPhone: string;
  lines: Array<{ product: CatalogProduct; quantity: number; /** The product's own name (the order line keeps the options apart). */ baseName?: string; optionDetails?: OptionDetail[] }>;
  status: OrderStatus;
  /** A discount code already taken (redeemed) for this order: the total is the subtotal minus its amount. */
  discount?: { id: string; code: string; amount: number };
  /** Delivery: its fee is added to the total (the discount applies to the products only). */
  shipping?: OrderShipping;
}): Promise<CatalogOrderRow> {
  await ensureSchema();
  if (!input.lines.length) throw new Error("A cart order needs at least one line");
  const lines = input.lines.map((line) => ({ product: line.product, quantity: Math.max(1, Math.floor(line.quantity)), baseName: line.baseName ?? line.product.name, optionDetails: line.optionDetails ?? [] }));
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = Math.round(lines.reduce((sum, line) => sum + line.product.price * line.quantity, 0) * 100) / 100;
  const total = Math.round((subtotal - (input.discount?.amount ?? 0) + (input.shipping?.fee ?? 0)) * 100) / 100;
  const now = new Date().toISOString();
  const id = `ord-${randomUUID()}`;
  const names = lines.map((line) => line.baseName).join("، ");

  const row = await prisma.catalogOrder.create({
    data: {
      id,
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      customerName: input.customerName.slice(0, 120),
      customerPhone: input.customerPhone.slice(0, 40),
      productId: lines[0].product.id,
      productName: names.length > MAX_NAME ? `${names.slice(0, MAX_NAME - 1)}…` : names,
      unitPrice: Math.round((subtotal / units) * 100) / 100,
      quantity: units,
      total,
      currency: lines[0].product.currency,
      status: input.status,
      createdAt: now,
      updatedAt: now
    }
  });
  for (const [index, line] of lines.entries()) {
    await prisma.$executeRaw`INSERT INTO catalog_order_items (order_id, line_no, product_id, product_name, unit_price, quantity) VALUES (${id}, ${index + 1}, ${line.product.id}, ${line.baseName}, ${line.product.price}, ${line.quantity})`;
    if (line.optionDetails.length) await prisma.$executeRaw`INSERT INTO catalog_order_item_options (order_id, line_no, options_json) VALUES (${id}, ${index + 1}, ${JSON.stringify(line.optionDetails)})`;
  }
  if (input.discount) await recordOrderDiscount(id, input.discount);
  if (input.shipping) await recordOrderShipping(id, input.shipping);
  else await recordOrderTable(id, input.conversationId);
  return {
    ...toOrder(row),
    items: lines.map((line) => ({ productId: line.product.id, productName: line.baseName, unitPrice: line.product.price, quantity: line.quantity, ...(line.optionDetails.length ? { options: line.optionDetails } : {}) })),
    ...(input.discount ? { discount: { code: input.discount.code, amount: input.discount.amount } } : {}),
    ...(input.shipping ? { shipping: input.shipping } : {})
  };
}

/**
 * Takes the units of every tracked-stock line at once. If any line cannot be covered, whatever was already taken
 * goes back and the product that failed is named - so two customers can never both buy the last unit.
 */
export async function reserveCartStock(tenantId: string, lines: Array<{ product: CatalogProduct; quantity: number }>): Promise<{ ok: true } | { ok: false; productName: string }> {
  const taken: Array<{ id: string; quantity: number }> = [];
  for (const line of lines) {
    if (line.product.stock <= 0) continue;
    const result = await prisma.product.updateMany({ where: { id: line.product.id, tenantId, stock: { gte: line.quantity } }, data: { stock: { decrement: line.quantity } } });
    if (result.count === 0) {
      for (const back of taken) await prisma.product.updateMany({ where: { id: back.id, tenantId }, data: { stock: { increment: back.quantity } } });
      return { ok: false, productName: line.product.name };
    }
    taken.push({ id: line.product.id, quantity: line.quantity });
  }
  return { ok: true };
}

/** Gives a cancelled order's units back to products that track stock (stock >= 0). */
export async function restockOrderUnits(tenantId: string, productId: string, quantity: number) {
  await prisma.product.updateMany({ where: { id: productId, tenantId, stock: { gte: 0 } }, data: { stock: { increment: quantity } } });
}

/** Gives a cancelled order's units back: line by line for a cart order, the single product otherwise. */
export async function restockOrder(order: { id: string; tenantId: string; productId: string; quantity: number }) {
  // The discount code the order used is given back with the stock.
  await releaseOrderDiscount(order.tenantId, order.id).catch((error) => console.error("Releasing a discount code failed", error));
  const items = (await getOrderItems([order.id])).get(order.id);
  // An order taken from a branch's stock gives the units back to that branch.
  const branch = (await getOrderBranches([order.id])).get(order.id);
  if (branch) {
    for (const item of items ?? [{ productId: order.productId, quantity: order.quantity }]) await restockBranch(order.tenantId, branch.id, item.productId, item.quantity);
    return;
  }
  if (items?.length) {
    for (const item of items) await restockOrderUnits(order.tenantId, item.productId, item.quantity);
    return;
  }
  await restockOrderUnits(order.tenantId, order.productId, order.quantity);
}

export async function updateOrderStatus(tenantId: string, id: string, status: OrderStatus): Promise<boolean> {
  await ensureSchema();
  const existing = await prisma.catalogOrder.findFirst({ where: { tenantId, id } });
  if (!existing) return false;
  await prisma.catalogOrder.update({ where: { id }, data: { status, updatedAt: new Date().toISOString() } });
  if (status === "cancelled" && existing.status !== "cancelled") await restockOrder(existing);
  return true;
}
