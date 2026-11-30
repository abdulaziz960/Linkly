import { afterEach, describe, expect, it, vi } from "vitest";
import { signZidWebhook, verifyZidWebhook } from "../lib/zid";

// The live server signs its own sessions with OAUTH_STATE_SECRET and sets neither AUTH_SECRET nor ZID_WEBHOOK_SECRET:
// every Zid event was answered 401 there while the other tests, which set AUTH_SECRET, passed.
describe("Zid webhook signature secrets", () => {
  afterEach(() => vi.unstubAllEnvs());
  const only = (name: string, value = "a-long-test-secret-of-32-characters!!") => {
    for (const key of ["ZID_WEBHOOK_SECRET", "AUTH_SECRET", "OAUTH_STATE_SECRET"]) vi.stubEnv(key, key === name ? value : "");
  };

  it.each(["ZID_WEBHOOK_SECRET", "AUTH_SECRET", "OAUTH_STATE_SECRET"])("accepts its own signature when only %s is set", (name) => {
    only(name);
    expect(verifyZidWebhook("ten-1", "order.create", signZidWebhook("ten-1", "order.create"))).toBe(true);
    expect(verifyZidWebhook("ten-2", "order.create", signZidWebhook("ten-1", "order.create"))).toBe(false);
  });

  it("refuses everything, and signs nothing guessable, when no secret is set", () => {
    only("none");
    expect(() => signZidWebhook("ten-1", "order.create")).toThrow();
    expect(verifyZidWebhook("ten-1", "order.create", "0".repeat(40))).toBe(false);
  });
});
