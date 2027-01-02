// What the platform team charges for anything added beyond a plan, in riyals a month before tax. The platform
// team can change the usual price (lib/extras-price-store.ts) and the price of any one client. Free of server imports, so client components can use it.
export const DEFAULT_EXTRA_PRICE_SAR = 150;
export const MAX_EXTRA_PRICE_SAR = 10_000;
export const MAX_EXTRA_USERS = 100;

export function isExtraPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_EXTRA_PRICE_SAR;
}
