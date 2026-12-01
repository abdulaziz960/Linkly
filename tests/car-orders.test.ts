import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyActivity, activityOfBusinessType, ACTIVITY_START_PLAN } from "../lib/business-activity";
import { activityPlanItems, activityComparisonRows } from "../lib/activity-pricing";
import { LARGE_ORG_PLAN as P899, NO_GRANTS, REGULAR_PLAN as P349, SMALL_ORG_PLAN as P599, buildPlanAccess } from "../lib/plan-access";
import { parsePaymentMethod } from "../lib/car-order-types";

const sent: Array<{ tenantId: string; event: string; data: Record<string, unknown> }> = [];
vi.mock("../lib/webhooks", async (original) => ({
  ...(await original<typeof import("../lib/webhooks")>()),
  triggerWebhookEvent: async (tenantId: string, event: string, data: Record<string, unknown>) => { sent.push({ tenantId, event, data }); }
}));
const session = vi.hoisted(() => ({ user: null as null | { id: string; name: string; email: string; role: string; tenantId: string } }));
vi.mock("../lib/auth", async (original) => ({ ...(await original<typeof import("../lib/auth")>()), getCurrentUser: async () => session.user }));

const db = join(process.cwd(), "tests", ".tmp-car-orders.db");
beforeAll(() => {
  if (existsSync(db)) unlinkSync(db);
  vi.stubEnv("DATABASE_URL", `file:${db}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(db + suffix)) unlinkSync(db + suffix);
});

const owner = (tenantId: string) => ({ id: `u-${tenantId}`, name: "المالك", email: `${tenantId}@x.sa`, role: "مالك الحساب", tenantId });

async function showroom(tenantId: string, plan: string) {
  const { ensureSchema } = await import("../lib/database");
  const { prisma } = await import("../lib/prisma");
  await ensureSchema();
  const later = new Date(Date.now() + 86_400_000).toISOString();
  await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "O", ownerEmail: `${tenantId}@x.sa`, plan, status: "نشط", renewalAt: later, createdAt: later, updatedAt: later } });
  for (const [key, name] of [["a", "بيان"], ["b", "الهام"]]) {
    await prisma.employee.create({ data: { id: `${tenantId}-${key}`, name, email: `${key}@${tenantId}.sa`, role: "موظف دعم", status: "متصل", permissions: "المحادثات, المواعيد", initial: name[0]!, tenantId } });
  }
  const { setTenantActivity } = await import("../lib/tenant-activity");
  await setTenantActivity(tenantId, "cars", "test");
  const { generateApiKey } = await import("../lib/developer-api");
  return generateApiKey(tenantId, "showroom");
}

async function send(key: { rawKey: string }, body: Record<string, unknown>) {
  const { POST } = await import("../app/api/v1/orders/route");
  const response = await POST(new NextRequest("http://localhost/api/v1/orders", { method: "POST", headers: { Authorization: `Bearer ${key.rawKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: (await response.json()) as { ok: boolean; error?: string; data?: { orderId: string; created: boolean; status: string; conversationId: string; assignment: { assigned: boolean; employee?: string } | null } } };
}

const newKey = async (name: string) => (await import("../lib/developer-api")).generateApiKey("t-cars", name);

async function patch(id: string, body: Record<string, unknown>) {
  const { PATCH } = await import("../app/api/car-orders/[id]/route");
  return PATCH(new NextRequest(`http://localhost/api/car-orders/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
}

describe("car showrooms as a business", () => {
  it("start at 349 with the requests section, and report sales from 599", () => {
    expect(ACTIVITY_START_PLAN.cars).toBe(P349);
    expect(activityOfBusinessType("car_dealer")).toBe("cars");
    expect(activityOfBusinessType("automotive")).toBe("other");
    const access = (plan: string) => buildPlanAccess(plan, "*", false, applyActivity(NO_GRANTS, "cars", plan));
    expect(access(P349).hiddenViews).toEqual(expect.arrayContaining(["catalog", "adLinks"]));
    expect(access(P349).hiddenViews).not.toContain("pipeline");
    expect(access(P349).blockedExtras).toContain("leadStats");
    expect(access(P599).blockedExtras).not.toContain("leadStats");
    expect(access(P599).lockedViews).toContain("developers");
    expect(access(P899).lockedViews).not.toContain("developers");
  });

  it("list their own features, with the system connection in the 899 package", () => {
    const card = (plan: string) => activityPlanItems("cars", { name: plan, employeeLimit: 3, allowedChannels: "whatsapp", messageQuota: 300 }, "ar").join(" | ");
    expect(card(P349)).toContain("كاش وتمويل وتمارا");
    expect(card(P899)).toContain("لربط نظام المعرض");
    expect(card(P599)).not.toContain("لربط نظام المعرض");
    expect(activityComparisonRows("cars").find((row) => row.en.startsWith("Showroom system"))!.cells).toEqual([false, false, false, true, true]);
    expect(activityComparisonRows("realestate").some((row) => row.en.startsWith("Showroom system"))).toBe(false);
  });

  it("read the payment method in Arabic or English", () => {
    expect(["كاش", "cash", "تمويل", "Financing", "تمارا", "TAMARA", ""].map(parsePaymentMethod)).toEqual(["cash", "cash", "finance", "finance", "tamara", "tamara", ""]);
    expect(parsePaymentMethod("شيك")).toBeNull();
  });
});

describe("requests from the showroom's system", () => {
  it("creates one request with its employee, and a resend with the same number only updates it", async () => {
    const key = await showroom("t-cars", P899);
    const { prisma } = await import("../lib/prisma");
    sent.length = 0;
    const first = await send(key, { orderNumber: "1247", customerPhone: "0501234567", customerName: "عميل", paymentMethod: "كاش", car: "كيا K5", assigneeEmail: "a@t-cars.sa" });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ created: true, status: "جديد", assignment: { assigned: true, employee: "بيان" } });
    const conversationId = first.body.data!.conversationId;
    const inbound = () => prisma.message.count({ where: { conversationId, direction: "in" } });
    expect(await inbound()).toBe(1);

    const again = await send(key, { orderNumber: "1247", status: "جاري العمل", assigneeEmail: "b@t-cars.sa" });
    expect(again.body.data).toMatchObject({ created: false, status: "جاري العمل", orderId: first.body.data!.orderId, assignment: { assigned: true, employee: "الهام" } });
    expect(await inbound()).toBe(1);
    // What their system sends is not sent back to it.
    expect(sent.filter((item) => item.event.startsWith("order."))).toEqual([]);
  });

  it("keeps several requests of one customer in one chat", async () => {
    const { listCarOrders } = await import("../lib/car-orders");
    const key = await newKey("second");
    const second = await send(key, { orderNumber: "1248", customerPhone: "0501234567", paymentMethod: "tamara", car: "كيا K4", assigneeEmail: "a@t-cars.sa" });
    const orders = (await listCarOrders("t-cars")).filter((order) => ["1247", "1248"].includes(order.orderNumber));
    expect(orders).toHaveLength(2);
    expect(new Set(orders.map((order) => order.conversationId)).size).toBe(1);
    // The employee already working with the customer keeps them.
    expect(second.body.data!.assignment).toMatchObject({ assigned: false });
  });

  it("keeps the payment method the customer chose, whoever sends another", async () => {
    const { listCarOrders } = await import("../lib/car-orders");
    const find = async (number: string) => (await listCarOrders("t-cars")).find((item) => item.orderNumber === number)!;
    const resent = await send(await newKey("method"), { orderNumber: "1247", paymentMethod: "تمويل" });
    expect(resent.status).toBe(200);
    expect((await find("1247")).paymentMethod).toBe("cash");
    session.user = owner("t-cars");
    sent.length = 0;
    expect((await patch((await find("1247")).id, { paymentMethod: "tamara" })).status).toBe(200);
    expect((await find("1247")).paymentMethod).toBe("cash");
    expect(sent.filter((item) => item.event.startsWith("order."))).toEqual([]);
    // Only a request that arrived without one takes it later, and from their system.
    const key = await newKey("blank");
    await send(key, { orderNumber: "3000", customerPhone: "0509990000" });
    await patch((await find("3000")).id, { paymentMethod: "cash" });
    expect((await find("3000")).paymentMethod).toBe("");
    await send(key, { orderNumber: "3000", paymentMethod: "tamara" });
    expect((await find("3000")).paymentMethod).toBe("tamara");
  });

  it("tells their system when the request or its employee changes in Linkly", async () => {
    const { listCarOrders } = await import("../lib/car-orders");
    const { prisma } = await import("../lib/prisma");
    const order = (await listCarOrders("t-cars")).find((item) => item.orderNumber === "1247")!;
    session.user = owner("t-cars");
    sent.length = 0;
    expect((await patch(order.id, { status: "تم البيع" })).status).toBe(200);
    expect(sent.find((item) => item.event === "order.updated")!.data).toMatchObject({ orderNumber: "1247", status: "تم البيع", previousStatus: "جاري العمل", paymentMethod: "كاش", assigneeEmail: "b@t-cars.sa", changedBy: "المالك" });
    // A sale marks the customer as won, for the ad platforms.
    expect((await prisma.conversation.findUnique({ where: { id: order.conversationId } }))!.pipelineStage).toBe("فاز");

    sent.length = 0;
    const { PATCH } = await import("../app/api/conversations/[id]/route");
    await PATCH(new NextRequest("http://localhost", { method: "PATCH", body: JSON.stringify({ assignee: "بيان", status: "assigned" }) }), { params: Promise.resolve({ id: order.conversationId }) });
    const moved = sent.filter((item) => item.event === "order.updated");
    // Only the request still open is reported.
    expect(moved.map((item) => item.data.orderNumber)).toEqual(["1248"]);
    expect(moved[0]!.data).toMatchObject({ assigneeName: "بيان", assigneeEmail: "a@t-cars.sa" });
  });

  it("shows an employee only the requests of their own customers, and lets them change no other", async () => {
    await send(await newKey("third"), { orderNumber: "2000", customerPhone: "0507654321", paymentMethod: "finance", assigneeEmail: "b@t-cars.sa" });
    session.user = { id: "u-a", name: "بيان", email: "a@t-cars.sa", role: "موظف دعم", tenantId: "t-cars" };
    const { GET } = await import("../app/api/car-orders/route");
    const data = ((await (await GET()).json()) as { data: { orders: Array<{ orderNumber: string }>; employees: string[] | null } }).data;
    expect(data.orders.map((item) => item.orderNumber).sort()).toEqual(["1247", "1248"]);
    expect(data.employees).toBeNull();
    const { listCarOrders } = await import("../lib/car-orders");
    const other = (await listCarOrders("t-cars")).find((item) => item.orderNumber === "2000")!;
    expect((await patch(other.id, { status: "ملغي" })).status).toBe(404);
  });

  it("refuses bad input", async () => {
    const key = await newKey("bad");
    expect((await send(key, { customerPhone: "0501234567" })).status).toBe(400);
    expect((await send(key, { orderNumber: "9", customerPhone: "123" })).status).toBe(400);
    expect((await send(key, { orderNumber: "9", customerPhone: "0501234567", paymentMethod: "شيك" })).status).toBe(400);
    // A refused request leaves nothing behind, so the number can be sent again.
    expect((await send(key, { orderNumber: "9", customerPhone: "0501112222" })).status).toBe(200);
  });

  it("is closed below the 899 package, and the dashboard page to other businesses", async () => {
    const key = await showroom("t-cars-599", P599);
    expect((await send(key, { orderNumber: "1", customerPhone: "0501234567" })).status).toBe(401);
    session.user = owner("t-cars-599");
    const { GET, POST } = await import("../app/api/car-orders/route");
    expect((await GET()).status).toBe(200);
    sent.length = 0;
    const added = await POST(new NextRequest("http://localhost/api/car-orders", { method: "POST", body: JSON.stringify({ customerPhone: "0503334444", paymentMethod: "cash", car: "النترا" }) }));
    expect(added.status).toBe(200);
    // No system to tell below 899.
    expect(sent.filter((item) => item.event.startsWith("order."))).toEqual([]);
    const { setTenantActivity } = await import("../lib/tenant-activity");
    await setTenantActivity("t-cars-599", "realestate", "test");
    expect((await GET()).status).toBe(403);
  });
});
