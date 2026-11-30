/** One call to a clinic API: the data, or the message to show the person. */
export async function clinicApi<T>(path: string, method = "GET", payload?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(payload === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
  }).catch(() => null);
  const body = (await response?.json().catch(() => null)) as { ok?: boolean; data?: T; error?: string } | null;
  return body?.ok ? { ok: true, data: body.data as T } : { ok: false, error: body?.error || "تعذر تنفيذ العملية" };
}

export const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
export const addDays = (date: string, days: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
export const weekdayName = (date: string, language: "ar" | "en") => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "ar-SA", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
export const monthDay = (date: string, language: "ar" | "en") => new Intl.DateTimeFormat(language === "en" ? "en-GB" : "ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
export function clockLabel(time: string, language: "ar" | "en") {
  const hour = Number(time.slice(0, 2));
  return `${hour % 12 || 12}:${time.slice(3)} ${language === "en" ? (hour < 12 ? "AM" : "PM") : hour < 12 ? "ص" : "م"}`;
}
