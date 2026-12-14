import { describe, expect, it } from "vitest";
import { buildNewOrderPayload, parseSallaProducts } from "../lib/salla";
import { buildOrderProductItem, choiceLabel, cleanOptionChoice, matchVariant, missingOptions, unitPrice } from "../lib/salla-product-options";

// Shaped like Salla's ProductDetails (GET /products/{id}): options[].values[] and skus[].related_option_values.
const dress = parseSallaProducts({
  data: [
    {
      id: 77,
      name: "فستان",
      sku: "DR",
      price: { amount: 174, currency: "SAR" },
      options: [
        { id: 10, name: "المقاس", type: "radio", required: true, values: [{ id: 101, name: "S", price: { amount: 0 } }, { id: 102, name: "M", price: { amount: 0 } }, { id: 103, name: "XL", is_out_of_stock: true }] },
        { id: 20, name: "اللون", type: "radio", values: [{ id: 201, name: "أحمر" }, { id: 202, name: "أسود" }] },
        { id: 30, name: "تغليف هدية", type: "checkbox", required: false, values: [{ id: 301, name: "علبة", price: { amount: 15, currency: "SAR" } }] },
        { id: 40, name: "بلا قيم", type: "radio", values: [] }
      ],
      skus: [{ id: 9, sku: "DR-M-BLK", price: { amount: 189, currency: "SAR" }, related_option_values: [102, 202] }]
    }
  ]
})[0];

describe("salla product options", () => {
  it("parses options, values and variants, dropping out-of-stock values and empty options", () => {
    expect(dress.options.map((option) => [option.id, option.type, option.required, option.values.map((value) => value.id)])).toEqual([
      ["10", "radio", true, ["101", "102"]],
      ["20", "radio", true, ["201", "202"]],
      ["30", "checkbox", false, ["301"]]
    ]);
    expect(dress.variants).toEqual([{ id: "9", sku: "DR-M-BLK", price: 189, valueIds: ["102", "202"] }]);
  });

  it("requires every radio option and required checkbox, nothing for a product without options", () => {
    expect(missingOptions(dress, {}).map((option) => option.id)).toEqual(["10", "20"]);
    expect(missingOptions(dress, { "10": ["102"] }).map((option) => option.id)).toEqual(["20"]);
    expect(missingOptions(dress, { "10": ["999"], "20": ["201"] }).map((option) => option.id)).toEqual(["10"]);
    expect(missingOptions(dress, { "10": ["102"], "20": ["201"] })).toEqual([]);
    expect(missingOptions({ options: [] }, {})).toEqual([]);
  });

  it("prices a line from its variant, or the base price plus the add-ons", () => {
    expect(matchVariant(dress, { "10": ["102"], "20": ["202"] })?.id).toBe("9");
    expect(unitPrice(dress, { "10": ["102"], "20": ["202"] })).toBe(189);
    expect(unitPrice(dress, { "10": ["101"], "20": ["201"], "30": ["301"] })).toBe(189);
    expect(unitPrice(dress, { "10": ["101"], "20": ["201"] })).toBe(174);
  });

  it("labels the chosen options in the product's order", () => {
    expect(choiceLabel(dress, { "20": ["202"], "10": ["102"], "30": ["301"] })).toBe("المقاس: M، اللون: أسود، تغليف هدية: علبة");
  });

  it("keeps only numeric option and value ids from a request body", () => {
    expect(cleanOptionChoice({ "10": ["102", 5, "x"], abc: ["1"], "20": "201", "30": [] })).toEqual({ "10": ["102", "5"] });
    expect(cleanOptionChoice(null)).toEqual({});
  });

  it("sends the options as Salla's Create Order expects: [{ id, value: [..] }]", () => {
    expect(buildOrderProductItem({ id: "77", quantity: 2, options: { "10": ["102"], "20": ["202"], "30": [] } })).toEqual({
      identifier_type: "id",
      identifier: 77,
      quantity: 2,
      options: [{ id: 10, value: ["102"] }, { id: 20, value: ["202"] }]
    });
  });

  it("leaves a product without options as before, and keeps two variants of one product apart", () => {
    const body = buildNewOrderPayload({
      customer: { name: "سارة", mobile: "966500000111", email: "s@example.com" },
      products: [{ id: "55", quantity: 1 }, { id: "77", quantity: 1, options: { "10": ["101"] } }, { id: "77", quantity: 3, options: { "10": ["102"] } }],
      acceptedMethods: ["mada"],
      delivery: { method: "none" }
    });
    expect(body.products).toEqual([
      { identifier_type: "id", identifier: 55, quantity: 1 },
      { identifier_type: "id", identifier: 77, quantity: 1, options: [{ id: 10, value: ["101"] }] },
      { identifier_type: "id", identifier: 77, quantity: 3, options: [{ id: 10, value: ["102"] }] }
    ]);
  });
});
