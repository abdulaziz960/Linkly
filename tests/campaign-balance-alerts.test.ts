import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const emails: Array<{ to: string; percent: number }> = [];
let mailDown = false;
vi.mock("../lib/email", async (original) => ({
  ...(await original<typeof import("../lib/email")>()),
  sendLowBalanceEmail: async (input: { to: string; percent: number }) => {
    if (mailDown) throw new Error("mail is down");
    await new Promise((resolve) => setTimeout(resolve, 20));
    return Boolean(emails.push(input));
  }
}));

const testDbPath = join(process.cwd(), "tests", ".tmp-balance-alerts.db");
const cleanUp = () => { for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`); };

// Loaded after DATABASE_URL points at the throwaway file.
let thresholdsToAlert: typeof import("../lib/campaign-balance-alerts").thresholdsToAlert;

beforeAll(async () => {
  cleanUp();
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
  ({ thresholdsToAlert } = await import("../lib/campaign-balance-alerts"));
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await (await import("../lib/prisma")).prisma.$disconnect();
  cleanUp();
});

describe("thresholdsToAlert", () => {
  it("alerts nothing while comfortably above every threshold", () => {
    expect(thresholdsToAlert(60)).toEqual([]);
  });

  it("crosses only the 50% threshold", () => {
    expect(thresholdsToAlert(45)).toEqual([50]);
  });

  it("crosses both 50% and 20% at once", () => {
    expect(thresholdsToAlert(18)).toEqual([50, 20]);
  });

  it("crosses all three thresholds when nearly empty", () => {
    expect(thresholdsToAlert(3)).toEqual([50, 20, 5]);
  });

  it("treats exactly-on-threshold as crossed", () => {
    expect(thresholdsToAlert(50)).toEqual([50]);
    expect(thresholdsToAlert(20)).toEqual([50, 20]);
    expect(thresholdsToAlert(5)).toEqual([50, 20, 5]);
  });

  it("treats zero or negative remaining as fully crossed", () => {
    expect(thresholdsToAlert(0)).toEqual([50, 20, 5]);
  });
});

describe("sendLowBalanceAlerts", () => {
  it("sends each threshold once per top-up, to every drained workspace", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { sendLowBalanceAlerts } = await import("../lib/campaign-balance-alerts");
    await ensureSchema();
    const at = new Date().toISOString();
    for (const [tenantId, balance] of [["t-low-1", 150], ["t-low-10", 400], ["t-full", 900]] as const) {
      await prisma.userAccount.create({ data: { id: `u-${tenantId}`, name: "المالك", email: `${tenantId}@example.test`, passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: at } });
      await prisma.campaignBalance.create({ data: { tenantId, balance, lastTopUpAmount: 1000, updatedAt: at } });
    }
    const run = async () => {
      emails.length = 0;
      await sendLowBalanceAlerts("http://localhost");
      return emails.map(({ to, percent }) => `${to.split("@")[0]} ${percent}`).sort();
    };

    expect(await run()).toEqual(["t-low-1 15", "t-low-1 15", "t-low-10 40"]);
    expect(await run()).toEqual([]);
    await prisma.campaignBalance.update({ where: { tenantId: "t-low-10" }, data: { balance: 190 } });
    expect(await run()).toEqual(["t-low-10 19"]);
    await prisma.campaignBalance.update({ where: { tenantId: "t-low-1" }, data: { balance: 900, lastTopUpAmount: 2000 } });
    expect(await run()).toEqual(["t-low-1 45"]);
  });

  it("sends once when two runs overlap, and again after a run that broke while sending", async () => {
    const { prisma } = await import("../lib/prisma");
    const { sendLowBalanceAlerts } = await import("../lib/campaign-balance-alerts");
    const at = new Date().toISOString();
    await prisma.userAccount.create({ data: { id: "u-overlap", name: "المالك", email: "overlap@example.test", passwordHash: "x", role: "مالك الحساب", tenantId: "t-overlap", createdAt: at } });
    await prisma.campaignBalance.create({ data: { tenantId: "t-overlap", balance: 30, lastTopUpAmount: 1000, updatedAt: at } });
    const logs = () => prisma.adminLog.findMany({ where: { clientId: "t-overlap" }, select: { message: true } });
    emails.length = 0;

    mailDown = true;
    await expect(sendLowBalanceAlerts("http://localhost")).rejects.toThrow("mail is down");
    mailDown = false;
    expect(await logs()).toEqual([]);

    const runs = await Promise.all([1, 2, 3].map(() => sendLowBalanceAlerts("http://localhost")));
    expect(emails).toHaveLength(3);
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(3);
    const messages = (await logs()).map((log) => log.message);
    expect(messages).toHaveLength(3);
    for (const message of messages) expect(message).toContain("تم إرسال");
  });

  it("alerts again after a top-up of the same size, however it was paid for", async () => {
    const { prisma } = await import("../lib/prisma");
    const { sendLowBalanceAlerts } = await import("../lib/campaign-balance-alerts");
    const { creditCampaignBalance } = await import("../lib/campaign-engine");
    const { applyConfirmedCampaignPayment, applyConfirmedSubscriptionPayment } = await import("../lib/subscriptions");
    const tenantId = "t-again";
    const at = new Date().toISOString();
    await prisma.userAccount.create({ data: { id: "u-again", name: "المالك", email: "again@example.test", passwordHash: "x", role: "مالك الحساب", tenantId, createdAt: at } });
    const payment = { tenantId, amount: 100, amountHalalas: 10000, status: "قيد الانتظار", createdAt: at };
    const drainAndRun = async () => {
      await prisma.campaignBalance.update({ where: { tenantId }, data: { balance: 400 } });
      emails.length = 0;
      await sendLowBalanceAlerts("http://localhost");
      await sendLowBalanceAlerts("http://localhost");
      return emails.length;
    };

    await creditCampaignBalance(tenantId, 1000);
    expect(await drainAndRun()).toBe(1);
    await creditCampaignBalance(tenantId, 1000);
    expect(await drainAndRun()).toBe(1);

    await prisma.campaignPayment.create({ data: { ...payment, id: "pay-again", messages: 1000 } });
    await applyConfirmedCampaignPayment("pay-again");
    expect(await drainAndRun()).toBe(1);

    await prisma.subscriptionPayment.create({ data: { ...payment, id: "sub-pay-again", planName: "باقة", planEmployeeLimit: 1, planMessageQuota: 1000, billingCycle: "شهري" } });
    await applyConfirmedSubscriptionPayment("sub-pay-again");
    expect(await drainAndRun()).toBe(1);

    // Email credit is another balance.
    await prisma.campaignPayment.create({ data: { ...payment, id: "pay-email-again", messages: 1000 } });
    await applyConfirmedCampaignPayment("pay-email-again");
    expect(await drainAndRun()).toBe(0);
    expect(await prisma.adminLog.count({ where: { clientId: tenantId, message: { contains: "تم إرسال تنبيه" } } })).toBe(4);
  });
});
