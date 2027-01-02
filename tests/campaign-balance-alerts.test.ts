import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const emails: Array<{ to: string; percent: number }> = [];
vi.mock("../lib/email", async (original) => ({
  ...(await original<typeof import("../lib/email")>()),
  sendLowBalanceEmail: async (input: { to: string; percent: number }) => Boolean(emails.push(input))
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
});
