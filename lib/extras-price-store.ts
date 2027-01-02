import { DEFAULT_EXTRA_PRICE_SAR, isExtraPrice } from "./extras-pricing";
import { prisma } from "./prisma";

/** The usual monthly price of each extra, before tax: shown on the website and filled in for a client who has no price of their own. */
export type ExtraPrices = { user: number; workspace: number };

let ready: Promise<void> | null = null;
function ensureTable() {
  ready ??= prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS extra_prices (key TEXT PRIMARY KEY, price INTEGER NOT NULL)`)
    .then(() => undefined).catch((error) => { ready = null; throw error; });
  return ready;
}

export async function getExtraPrices(): Promise<ExtraPrices> {
  await ensureTable();
  const rows = await prisma.$queryRaw<Array<{ key: string; price: number | bigint }>>`SELECT key, price FROM extra_prices`;
  const priceOf = (key: keyof ExtraPrices) => Number(rows.find((row) => row.key === key)?.price ?? DEFAULT_EXTRA_PRICE_SAR);
  return { user: priceOf("user"), workspace: priceOf("workspace") };
}

/** Clients who already have a price keep it. A usual price is at least one riyal: free is decided per client. */
export async function saveExtraPrices(input: { user?: unknown; workspace?: unknown } | null): Promise<{ ok: true; prices: ExtraPrices } | { ok: false; error: string }> {
  const { user, workspace } = input ?? {};
  if (!isExtraPrice(user) || !isExtraPrice(workspace) || user < 1 || workspace < 1) return { ok: false, error: "السعر رقم صحيح بين 1 و10000 ريال" };
  await ensureTable();
  await prisma.$transaction((["user", "workspace"] as const).map((key) => {
    const price = key === "user" ? user : workspace;
    return prisma.$executeRaw`INSERT INTO extra_prices (key, price) VALUES (${key}, ${price}) ON CONFLICT (key) DO UPDATE SET price = excluded.price`;
  }));
  return { ok: true, prices: { user, workspace } };
}
