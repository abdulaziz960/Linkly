import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

let admin: { name: string } | null = { name: "مدير المنصة" };
let currentUser: Record<string, unknown> | null = null;
let storeBilled = false;
vi.mock("../lib/admin-auth", () => ({ requirePlatformAdmin: async () => admin }));
vi.mock("../lib/origin-guard", () => ({ isTrustedOrigin: () => true }));
vi.mock("../lib/admin-audit", () => ({ recordAdminAction: async () => undefined }));
vi.mock("../lib/auth", () => ({ getCurrentUser: async () => currentUser }));
vi.mock("../lib/salla-billing", async (original) => ({ ...(await original<typeof import("../lib/salla-billing")>()), isSallaBilled: async () => storeBilled }));
vi.mock("../lib/moyasar", async (original) => ({ ...(await original<typeof import("../lib/moyasar")>()), isMoyasarConfigured: () => true }));

import { prisma } from "../lib/prisma";
import { ensureSchema } from "../lib/database";
import { getEmployeeLimitForTenant } from "../lib/employee-limits";
import { extraUsersCharge, getExtraUsers, subscriptionPrice } from "../lib/extra-users";
import { getExtraPrices } from "../lib/extras-price-store";
import { PAYMENT_STATUS } from "../lib/payment-status";
import { applyVerifiedGatewayOutcome, deleteTenant, getSubscriptions } from "../lib/subscriptions";
import * as route from "../app/api/admin/clients/[id]/extra-users/route";
import * as pricesRoute from "../app/api/admin/extra-prices/route";
import * as limitRoute from "../app/api/employees/limit/route";
import { POST as checkout } from "../app/api/billing/checkout/route";

const tenant = `extra-users-${Date.now()}`;
const plan = { id: `plan-${tenant}`, name: `باقة ${tenant}`, monthlyPrice: 300 };
const request = (method: string, body?: unknown) => new NextRequest("http://localhost/x", { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id = tenant) => ({ params: Promise.resolve({ id }) });
const put = (extraUsers: unknown, unitPrice: unknown = 150, id = tenant) => route.PUT(request("PUT", { extraUsers, unitPrice }), params(id));
const addEmployee = (n: number) => prisma.employee.create({ data: { id: `emp-${tenant}-${n}`, name: `موظف ${n}`, email: `${n}-${tenant}@x.test`, role: n ? "موظف دعم" : "مالك الحساب", status: "متصل", permissions: "الكل", initial: "م", tenantId: tenant } });

beforeAll(async () => {
  await ensureSchema();
  const at = new Date().toISOString();
  await prisma.plan.create({ data: { ...plan, employeeLimit: 2, sortOrder: 98, active: 1, allowedChannels: "whatsapp", messageQuota: 0, createdAt: at, updatedAt: at } });
  await prisma.subscription.create({ data: { id: `sub-${tenant}`, tenantId: tenant, companyName: "x", ownerName: "x", ownerEmail: `${tenant}@x.test`, plan: plan.name, status: "نشط", employeeLimit: 2, amount: 300, billingCycle: "شهري", renewalAt: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10), createdAt: at, updatedAt: at } });
  for (const n of [0, 1]) await addEmployee(n);
  currentUser = { id: `user-${tenant}`, name: "مالك", email: `${tenant}@x.test`, role: "مالك الحساب", tenantId: tenant };
});

describe("users added beyond the plan", () => {
  it("starts from the usual price, which the platform team can change", async () => {
    expect(await getExtraPrices()).toEqual({ user: 150, workspace: 150 });
    expect((await pricesRoute.PUT(request("PUT", { user: 0, workspace: 150 }))).status).toBe(400);
    expect((await pricesRoute.PUT(request("PUT", { user: 170, workspace: 180 }))).status).toBe(200);
    expect(await getExtraUsers(tenant)).toEqual({ count: 0, unitPrice: 170 });
    await pricesRoute.PUT(request("PUT", { user: 150, workspace: 150 }));
    expect((await (await route.GET(request("GET"), params())).json()).data).toMatchObject({ extraUsers: 0, unitPrice: 150, planLimit: 2, usersNow: 2, otherCharges: 300, totalWithExtras: null });
  });

  it("opens the seats at once without charging the period already paid, and closes a checkout carrying the old total", async () => {
    expect((await (await limitRoute.GET()).json()).data).toMatchObject({ used: 2, limit: 2, contactUrl: expect.stringContaining("https://wa.me/") });
    await prisma.subscriptionPayment.create({ data: { id: `open-${tenant}`, tenantId: tenant, amount: 300, status: PAYMENT_STATUS.pending, createdAt: new Date().toISOString(), planName: plan.name, initiatedBy: "owner" } });
    expect((await put(2)).status).toBe(200);
    expect(await getEmployeeLimitForTenant(tenant)).toBe(4);
    expect((await prisma.subscriptionPayment.findUnique({ where: { id: `open-${tenant}` } }))!.status).toBe(PAYMENT_STATUS.expired);
    expect(await prisma.subscription.findUnique({ where: { tenantId: tenant } })).toMatchObject({ employeeLimit: 2, amount: 300 });
    expect((await getSubscriptions()).find((row) => row.tenantId === tenant)).toMatchObject({ employeeLimit: 2, extraUsers: 2, extraUserPrice: 150 });
  });

  it("puts their price in the next payment, and a renewal keeps the seats", async () => {
    const subscription = (await prisma.subscription.findUnique({ where: { tenantId: tenant } }))!;
    expect(await subscriptionPrice(tenant, subscription, plan, "شهري")).toBe(600);
    expect(await extraUsersCharge(tenant, "سنوي")).toBe(2700); // 300 x 12 less the yearly 25%
    const { paymentId } = await (await checkout(request("POST", { planId: plan.id, billingCycle: "شهري" }))).json();
    expect(await prisma.subscriptionPayment.findUnique({ where: { id: paymentId } })).toMatchObject({ amount: 600, amountHalalas: 69000, listPrice: 600 });
    await applyVerifiedGatewayOutcome("subscription", paymentId, "paid");
    expect(await prisma.subscription.findUnique({ where: { tenantId: tenant } })).toMatchObject({ amount: 600, employeeLimit: 2 });
    expect(await getEmployeeLimitForTenant(tenant)).toBe(4);
    // The next one is the same 600: what was paid last time is never added up again.
    expect((await (await route.GET(request("GET"), params())).json()).data).toMatchObject({ otherCharges: 300, extraUsers: 2, totalWithExtras: 600 });
  });

  it("charges the price agreed with the client, free included", async () => {
    await put(2, 99);
    expect(await extraUsersCharge(tenant, "شهري")).toBe(198);
    await put(2, 0);
    expect(await extraUsersCharge(tenant, "شهري")).toBe(0);
    expect(await getEmployeeLimitForTenant(tenant)).toBe(4);
  });

  it("does not take away seats that are in use", async () => {
    await put(2);
    await addEmployee(2);
    expect((await put(0)).status).toBe(409);
    expect((await put(1)).status).toBe(200);
    await prisma.employee.delete({ where: { id: `emp-${tenant}-2` } });
    expect((await put(0)).status).toBe(200);
  });

  it("refuses wrong values, unknown clients, a price on a store's bill, and anyone without permission", async () => {
    for (const count of [-1, 1.5, "2", 101, null]) expect((await put(count)).status).toBe(400);
    for (const price of [-1, 1.5, "150", 10001]) expect((await put(1, price)).status).toBe(400);
    expect((await put(1, 150, "tenant-missing")).status).toBe(404);
    storeBilled = true;
    expect((await put(1, 150)).status).toBe(409);
    expect((await put(1, 0)).status).toBe(200);
    storeBilled = false;
    admin = null;
    expect((await put(1)).status).toBe(403);
    expect((await pricesRoute.PUT(request("PUT", { user: 1, workspace: 1 }))).status).toBe(403);
    admin = { name: "مدير المنصة" };
  });

  it("is removed with the client", async () => {
    await put(1, 99);
    await deleteTenant(tenant);
    expect((await getExtraUsers(tenant)).count).toBe(0);
  });
});
