import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const allowed = new Set<string>();

vi.mock("../lib/auth", () => ({ getCurrentUser: async () => ({ email: "a@b.test", tenantId: "t1", role: "موظف" }) }));
vi.mock("../lib/permissions-server", () => ({ userHasViewPermission: async (_user: unknown, view: string) => allowed.has(view) }));
vi.mock("../lib/segments", () => ({ getUnsubscribedCustomers: async () => [{ name: "عميل", phone: "966500000001", unsubscribedAt: "", campaignName: "" }] }));
vi.mock("../lib/segments-email", () => ({ getEmailUnsubscribed: async () => [] }));

async function statusFor(query: string) {
  const { GET } = await import("../app/api/segments/unsubscribed/route");
  return (await GET(new NextRequest(`http://localhost/api/segments/unsubscribed${query}`))).status;
}

describe("who may read the unsubscribed list", () => {
  beforeEach(() => allowed.clear());

  it("opens to whoever runs that channel's campaigns, without the segments page", async () => {
    allowed.add("campaigns");
    expect(await statusFor("")).toBe(200);
    expect(await statusFor("?channel=email")).toBe(403);
    allowed.clear();
    allowed.add("emailPromotions");
    expect(await statusFor("?channel=email")).toBe(200);
    expect(await statusFor("")).toBe(403);
  });

  it("stays open with the segments page and closed without any of them", async () => {
    expect(await statusFor("")).toBe(403);
    allowed.add("segments");
    expect(await statusFor("")).toBe(200);
    expect(await statusFor("?channel=email")).toBe(200);
  });
});
