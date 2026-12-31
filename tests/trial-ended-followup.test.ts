import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-trial-ended.db");
// Slow enough for the overlapping runs below to meet while the mail is going out.
const slowMail = vi.hoisted(() => () => vi.fn(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); return true; }));
const sendTrialEndedEmail = vi.hoisted(() => slowMail());
const sendTrialEndingEmail = vi.hoisted(() => slowMail());
const sendSubscriptionRenewalEmail = vi.hoisted(() => slowMail());
vi.mock("../lib/email", async (original) => ({ ...(await original<object>()), sendTrialEndedEmail, sendTrialEndingEmail, sendSubscriptionRenewalEmail }));

beforeAll(() => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("AUTH_SECRET", "test-auth-secret-with-at-least-32-characters");
});

afterAll(async () => {
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

describe("trial-ended follow-up", () => {
  it("emails the owner once, only for trials that ended recently", async () => {
    const { prisma } = await import("../lib/prisma");
    const { ensureSchema } = await import("../lib/database");
    const { sendTrialEndedFollowUps } = await import("../lib/subscriptions");
    await ensureSchema();
    const now = new Date();
    const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
    const make = async (tenantId: string, renewalAt: string) => {
      await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "مالك", ownerEmail: `${tenantId}@example.com`, plan: "تجربة", status: "تجربة", employeeLimit: 3, amount: 0, billingCycle: "تجربة", renewalAt, createdAt: now.toISOString(), updatedAt: now.toISOString() } });
      await prisma.userAccount.create({ data: { id: `u-${tenantId}`, email: `${tenantId}@example.com`, name: "مالك", passwordHash: "x", tenantId, role: "مالك الحساب", createdAt: now.toISOString() } });
    };
    await make("t-just-ended", at(-2));
    await make("t-old", at(-24 * 10));
    await make("t-running", at(48));

    expect(await sendTrialEndedFollowUps("https://example.test")).toEqual({ sent: 1 });
    expect(sendTrialEndedEmail).toHaveBeenCalledTimes(1);
    expect(sendTrialEndedEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "t-just-ended@example.com" }));
    expect(await sendTrialEndedFollowUps("https://example.test")).toEqual({ sent: 0 });
  });

  it("sends every reminder once when runs overlap", async () => {
    const { prisma } = await import("../lib/prisma");
    const { sendSubscriptionRenewalReminders, sendTrialEndedFollowUps, sendTrialEndingReminders } = await import("../lib/subscriptions");
    const now = Date.now();
    const make = async (tenantId: string, status: string, hours: number) => {
      const at = new Date(now).toISOString();
      await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "مالك", ownerEmail: `${tenantId}@example.com`, plan: "باقة", status, employeeLimit: 3, amount: 0, billingCycle: "شهري", renewalAt: new Date(now + hours * 3_600_000).toISOString(), createdAt: at, updatedAt: at } });
      await prisma.userAccount.create({ data: { id: `u-${tenantId}`, email: `${tenantId}@example.com`, name: "مالك", passwordHash: "x", tenantId, role: "مالك الحساب", createdAt: at } });
    };
    await make("o-ending", "تجربة", 20);
    await make("o-ended", "تجربة", -2);
    await make("o-renewal", "نشط", 48);

    for (const [run, mail] of [[sendTrialEndingReminders, sendTrialEndingEmail], [sendTrialEndedFollowUps, sendTrialEndedEmail], [sendSubscriptionRenewalReminders, sendSubscriptionRenewalEmail]] as const) {
      mail.mockClear();
      // A moment apart: vitest gives the real mail module to some imports made at the very same time.
      const runs = await Promise.all([0, 50, 100].map(async (wait) => {
        await new Promise((resolve) => setTimeout(resolve, wait));
        return run("https://example.test");
      }));
      expect(mail).toHaveBeenCalledTimes(1);
      expect(runs.reduce((sum, { sent }) => sum + sent, 0)).toBe(1);
      expect(await run("https://example.test")).toEqual({ sent: 0 });
    }
    const messages = (await prisma.adminLog.findMany({ where: { clientId: { startsWith: "o-" } } })).map((log) => log.message);
    expect(messages).toHaveLength(3);
    for (const message of messages) expect(message).toContain("] تم إرسال");
  });

  it("reminds before every renewal, and does not repeat a reminder sent before the marker carried the date", async () => {
    const { prisma } = await import("../lib/prisma");
    const { sendSubscriptionRenewalReminders } = await import("../lib/subscriptions");
    const tenantId = "p-renewal";
    const day = 86_400_000;
    const now = Date.now();
    const iso = (days: number) => new Date(now + days * day).toISOString();
    await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "مالك", ownerEmail: "p@example.com", plan: "باقة", status: "نشط", employeeLimit: 3, amount: 0, billingCycle: "شهري", renewalAt: iso(2), createdAt: iso(-28), updatedAt: iso(0) } });
    await prisma.userAccount.create({ data: { id: `u-${tenantId}`, email: "p@example.com", name: "مالك", passwordHash: "x", tenantId, role: "مالك الحساب", createdAt: iso(-28) } });
    const oldLog = (id: string, createdAt: string) => prisma.adminLog.create({ data: { id, at: "", clientId: tenantId, clientName: tenantId, source: "", level: "معلومة", message: `[renewal-reminder-3d:${tenantId}] تم إرسال`, createdAt } });
    const remindersSent = async () => {
      sendSubscriptionRenewalEmail.mockClear();
      await sendSubscriptionRenewalReminders("https://example.test");
      await sendSubscriptionRenewalReminders("https://example.test");
      return sendSubscriptionRenewalEmail.mock.calls.length;
    };

    await oldLog("log-old-period", iso(-30));
    await oldLog("log-this-period", iso(-0.5));
    expect(await remindersSent()).toBe(0);
    await prisma.adminLog.delete({ where: { id: "log-this-period" } });
    expect(await remindersSent()).toBe(1);
    // Renewed, and the next period is about to end.
    await prisma.subscription.update({ where: { tenantId }, data: { renewalAt: iso(2.5 + 30) } });
    expect(await remindersSent()).toBe(0);
    vi.useFakeTimers({ now: now + 30 * day, toFake: ["Date"] });
    try {
      expect(await remindersSent()).toBe(1);
      // The last day has its own reminder.
      vi.setSystemTime(now + 32 * day);
      expect(await remindersSent()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reminds a trial a day before it ends and again in the last hours", async () => {
    const { prisma } = await import("../lib/prisma");
    const { sendTrialEndingReminders } = await import("../lib/subscriptions");
    const tenantId = "q-trial";
    const at = new Date().toISOString();
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    await prisma.subscription.create({ data: { id: `sub-${tenantId}`, tenantId, companyName: tenantId, ownerName: "مالك", ownerEmail: "q@example.com", plan: "باقة", status: "تجربة", employeeLimit: 3, amount: 0, billingCycle: "تجربة", renewalAt: inHours(20), createdAt: at, updatedAt: at } });
    await prisma.userAccount.create({ data: { id: `u-${tenantId}`, email: "q@example.com", name: "مالك", passwordHash: "x", tenantId, role: "مالك الحساب", createdAt: at } });
    sendTrialEndingEmail.mockClear();
    for (const hours of [20, 7, 5, 1]) {
      await prisma.subscription.update({ where: { tenantId }, data: { renewalAt: inHours(hours) } });
      await sendTrialEndingReminders("https://example.test");
    }
    expect(sendTrialEndingEmail.mock.calls.map((call) => (call as unknown as [{ hoursLeft: number }])[0].hoursLeft)).toEqual([20, 5]);
  });
});
