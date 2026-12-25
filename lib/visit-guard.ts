// Limits on the public visit counter, kept in memory: a flood is refused without touching the database.
const PER_ADDRESS_A_MINUTE = 60;
const ALL_A_MINUTE = 600;
const ALL_A_DAY = 50_000;

let minute = 0;
let day = 0;
let thisDay = 0;
let thisMinute = 0;
let addresses = new Map<string, number>();

export function mayCountVisit(address: string, now = Date.now()) {
  if (Math.floor(now / 60_000) !== minute) { minute = Math.floor(now / 60_000); thisMinute = 0; addresses = new Map(); }
  if (Math.floor(now / 86_400_000) !== day) { day = Math.floor(now / 86_400_000); thisDay = 0; }
  const used = addresses.get(address) ?? 0;
  if (used >= PER_ADDRESS_A_MINUTE || thisMinute >= ALL_A_MINUTE || thisDay >= ALL_A_DAY) return false;
  addresses.set(address, used + 1);
  thisMinute += 1;
  thisDay += 1;
  return true;
}

/**
 * What tells one network from another. Google's load balancer ends the list with "visitor, itself", and Cloud Run
 * reached directly ends it with the visitor, so the last two entries hold the part a visitor cannot make up.
 */
export function networkAddress(headers: Headers) {
  return (headers.get("x-forwarded-for") ?? "").split(",").slice(-2).map((part) => part.trim()).join(",") || "unknown";
}

/** Only our own pages may report a visit. */
export function fromOwnPage(headers: Headers) {
  const site = headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = headers.get("origin");
  return Boolean(origin) && URL.parse(origin!)?.host === headers.get("host");
}
