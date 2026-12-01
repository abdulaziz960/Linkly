// What a car showroom's customer request is made of. Pure (no database), shared by the dashboard and the server.

export const PAYMENT_METHODS = ["cash", "finance", "tamara"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number] | "";

export const PAYMENT_LABELS: Record<PaymentMethod, { ar: string; en: string }> = {
  cash: { ar: "كاش", en: "Cash" },
  finance: { ar: "تمويل", en: "Financing" },
  tamara: { ar: "تمارا", en: "Tamara" },
  "": { ar: "غير محدد", en: "Not set" }
};

const PAYMENT_NAMES: Record<string, PaymentMethod> = {
  cash: "cash", "كاش": "cash", "نقد": "cash", "نقدي": "cash", "نقدا": "cash", "نقداً": "cash",
  finance: "finance", financing: "finance", "تمويل": "finance",
  tamara: "tamara", "تمارا": "tamara", "تمارة": "tamara"
};

/** The payment method an outside system (or a form) means by this word, or null when it is none of the three. */
export function parsePaymentMethod(value: unknown): PaymentMethod | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (!key) return "";
  return Object.hasOwn(PAYMENT_NAMES, key) ? PAYMENT_NAMES[key] : null;
}

export const NEW_STATUS = "جديد";
export const SOLD_STATUS = "تم البيع";
export const CANCELLED_STATUS = "ملغي";
/** The statuses offered in the dashboard. A showroom's own system may send any other, which is kept as it is. */
export const DEFAULT_ORDER_STATUSES = [NEW_STATUS, "جاري العمل", SOLD_STATUS, CANCELLED_STATUS];

export const isOpenStatus = (status: string) => status !== SOLD_STATUS && status !== CANCELLED_STATUS;

export type CarOrder = {
  id: string;
  conversationId: string;
  orderNumber: string;
  paymentMethod: PaymentMethod;
  car: string;
  trim: string;
  color: string;
  /** Whole riyals as digits, "" when unknown (lib/car-catalog.ts). */
  price: string;
  status: string;
  /** What else the customer wrote with the request (all optional). */
  email: string;
  city: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerPhone: string;
  assignee: string;
};
