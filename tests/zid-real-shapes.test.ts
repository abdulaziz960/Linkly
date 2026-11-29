import { describe, expect, it } from "vitest";
import { normalizeZidCart, normalizeZidOrder, parseZidWebhook } from "../lib/zid";

// Shapes as Zid's API documents them (docs.zid.sa: view abandoned cart, view order). The earlier tests used guessed ones.
const cart = {
  id: "b978fcc2-ccd0-45f6-81a7-7ab1f3b8f85d",
  url: "https://osama.zid.store/checkout/fromBasket/3:694ff0d8df6032a7697a3849",
  customer_name: "سارة العتيبي",
  customer_mobile: "966500000005",
  cart_total: 509.8254,
  cart_total_string: "509.83 ر.س"
};
const expected = { id: cart.id, customerName: "سارة العتيبي", customerPhone: "966500000005", total: 509.8254, currency: "SAR", url: cart.url };

describe("Zid abandoned cart", () => {
  it("reads the view response and the list item", () => {
    expect(normalizeZidCart({ status: "object", abandoned_cart: cart, message: {} })).toEqual(expected);
    expect(normalizeZidCart({ ...cart, cart_id: "3:694ff0d8df6032a7697a3849", currency_code: "SAR" })).toEqual(expected);
  });

  it("reads a webhook delivery, wrapped or not", () => {
    for (const body of [cart, { abandoned_cart: cart }, { data: cart }]) {
      expect(parseZidWebhook("abandoned_cart.created", body)).toMatchObject({ type: "abandoned.cart", cart: expected });
    }
  });
});

describe("Zid order shipment", () => {
  it("reads the tracking number and link under the shipping method", () => {
    const order = normalizeZidOrder({ order: { id: 62451877, order_status: { code: "indelivery", name: "جاري التوصيل" }, shipping: { method: { name: "سمسا", tracking: { number: "TRK9", url: "https://track.example/TRK9" } } } } });
    expect(order).toMatchObject({ reference: "62451877", trackingNumber: "TRK9", trackingUrl: "https://track.example/TRK9", shippingCompany: "سمسا" });
  });
});
