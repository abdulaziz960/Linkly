/** Public product availability, shared by landing demos and plan comparison. */
export const PENDING_MESSAGING_CHANNELS = ["tiktok"] as const;
export function isMessagingPending(channel: string) {
  return PENDING_MESSAGING_CHANNELS.some((pending) => pending === channel);
}

/**
 * Channels that are being finished: not listed among the plans' features or on the public site, and locked
 * ("coming soon") on the channels page. Emptying this list (and the lock in SettingsView) brings them back.
 */
export const HIDDEN_CHANNELS: readonly string[] = ["youtube", "linkedin", "sms", "google_maps"];
/** Channels the dashboard's channel pages leave out altogether (no "coming soon" card), unless the workspace already connected one. */
export const DASHBOARD_HIDDEN_CHANNELS: readonly string[] = ["google_maps", "youtube"];

export function isHiddenChannel(channel: string) {
  return HIDDEN_CHANNELS.includes(channel);
}

export const STORE_INTEGRATION_SUMMARY = {
  ar: "تكامل سلة وزد لمتابعة الطلبات والسلات المتروكة وإرسال إشعارات واتساب. ربط سلة متاح في جميع الباقات، وربط زد متاح لباقات المتاجر الإلكترونية من الباقة الأولى، ولبقية الأنشطة من باقة المؤسسات الكبيرة، ويتطلب تفعيل الربط. كتالوج المنتجات والشراء من واتساب يبدأ من الباقة العادية للمطاعم والمحلات والبيع بدون متجر. شوبيفاي قريبًا.",
  en: "Salla and Zid integrations cover orders, abandoned carts and WhatsApp notifications. Salla is available on every plan. Zid is included from the first plan for online stores, and from Large Enterprises for other businesses, with an enabled connection. The product catalog and buying on WhatsApp start on the Regular plan for restaurants, shops and sellers without a store. Shopify is coming soon."
};
