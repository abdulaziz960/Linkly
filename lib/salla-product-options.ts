// Pure helpers for a Salla product's options (size, color...) in the new-order form; client-safe (no server imports).

type Json = Record<string, unknown>;
function obj(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}
function str(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

export type SallaOptionValue = { id: string; name: string; price: number };
export type SallaProductOption = { id: string; name: string; type: "radio" | "checkbox"; required: boolean; values: SallaOptionValue[] };
export type SallaVariant = { id: string; sku: string; price: number; valueIds: string[] };
export type SallaProduct = { id: string; name: string; sku: string; price: number; currency: string; options: SallaProductOption[]; variants: SallaVariant[] };

/** Chosen values per option id: { "<option id>": ["<value id>", ...] }. */
export type OptionChoice = Record<string, string[]>;

/** Pure: an option choice from a request body, kept to numeric ids (at most 20 options, 20 values each). */
export function cleanOptionChoice(raw: unknown): OptionChoice {
  const choice: OptionChoice = {};
  for (const [optionId, values] of Object.entries(obj(raw)).slice(0, 20)) {
    if (!/^\d+$/.test(optionId) || !Array.isArray(values)) continue;
    const ids = values.map(str).filter((valueId) => /^\d+$/.test(valueId)).slice(0, 20);
    if (ids.length) choice[optionId] = ids;
  }
  return choice;
}

/** Pure: the options of `product` that still need a choice (the order cannot go to Salla without them). */
export function missingOptions(product: Pick<SallaProduct, "options">, choice: OptionChoice): SallaProductOption[] {
  return product.options.filter((option) => option.required && !(choice[option.id] ?? []).some((valueId) => option.values.some((value) => value.id === valueId)));
}

/** Pure: the variant whose option values are all chosen, for its price (null when none or no variants). */
export function matchVariant(product: Pick<SallaProduct, "variants">, choice: OptionChoice): SallaVariant | null {
  const chosen = new Set(Object.values(choice).flat());
  return product.variants.find((variant) => variant.valueIds.length > 0 && variant.valueIds.every((valueId) => chosen.has(valueId))) ?? null;
}

/** Pure: approximate unit price for a product with the chosen options. */
export function unitPrice(product: Pick<SallaProduct, "price" | "options" | "variants">, choice: OptionChoice): number {
  const variant = matchVariant(product, choice);
  if (variant && variant.price) return variant.price;
  const extra = product.options.reduce((sum, option) => sum + option.values.filter((value) => (choice[option.id] ?? []).includes(value.id)).reduce((total, value) => total + value.price, 0), 0);
  return product.price + extra;
}

/** Pure: "المقاس: M، اللون: أحمر" for the chosen values, in the product's option order. */
export function choiceLabel(product: Pick<SallaProduct, "options">, choice: OptionChoice, separator = "، "): string {
  return product.options
    .map((option) => {
      const names = option.values.filter((value) => (choice[option.id] ?? []).includes(value.id)).map((value) => value.name);
      return names.length ? `${option.name}: ${names.join(" + ")}` : "";
    })
    .filter(Boolean)
    .join(separator);
}

/** Pure: one `products` item of POST /orders. Options go as [{ id: <option id>, value: ["<value id>"] }] (Salla's Create Order schema). */
export function buildOrderProductItem(item: { id: string; quantity: number; options?: OptionChoice }): Record<string, unknown> {
  const options = Object.entries(item.options ?? {})
    .map(([optionId, valueIds]) => ({ id: Number(optionId) || optionId, value: valueIds.map(String).filter(Boolean) }))
    .filter((option) => option.value.length > 0);
  return { identifier_type: "id", identifier: Number(item.id) || item.id, quantity: Math.max(1, Math.floor(item.quantity) || 1), ...(options.length ? { options } : {}) };
}
