import { describe, expect, it } from "vitest";
import { parseSallaWebhook } from "../lib/salla";
import { templateVariable } from "../lib/store-engine";
import { normalizeStoreSettings } from "../lib/store-settings";

describe("Salla communication messages", () => {
  it("reads Salla's WhatsApp message event", () => {
    const event = parseSallaWebhook({ event: "communication.whatsapp.send", merchant: 292111819, data: { notifiable: ["+966560000000"], type: "order.status.updated", content: "طلبك في الطريق", entity: { id: 5, type: "order" } } });
    expect(event).toEqual({ type: "communication.whatsapp", merchantId: "292111819", message: { phones: ["966560000000"], content: "طلبك في الطريق", kind: "order.status.updated", entity: "order:5" } });
  });

  it("ignores a message with no number or no text", () => {
    expect(parseSallaWebhook({ event: "communication.whatsapp.send", merchant: 1, data: { notifiable: [], content: "x" } }).type).toBe("ignored");
    expect(parseSallaWebhook({ event: "communication.whatsapp.send", merchant: 1, data: { notifiable: ["+966560000000"], content: " " } }).type).toBe("ignored");
  });

  it("keeps a template variable on one line", () => {
    expect(templateVariable("مرحبا\n\nطلبك    جاهز\tالآن")).toBe("مرحبا - طلبك جاهز - الآن");
  });

  it("is on by default with no template", () => {
    expect(normalizeStoreSettings({}).sallaMessages).toEqual({ enabled: true, template: "", statusNow: false });
  });
});
