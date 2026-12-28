import { existsSync, unlinkSync } from "fs";
import { join } from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const testDbPath = join(process.cwd(), "tests", ".tmp-push-android.db");
const sendNotification = vi.hoisted(() => vi.fn());
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification } }));
vi.mock("../lib/auth", () => ({ getCurrentUser: async () => ({ id: "u-1", tenantId: "t-1" }) }));

const token = "device_token-1:APA91b_abcdefghijklmnop";
const payload = { title: "عميل", body: "مرحبا", url: "/dashboard?view=inbox", tag: "conversation-1" };
let fcmStatus = 200;
const fetchMock = vi.fn<typeof fetch>(async (url) =>
  String(url).startsWith("http://metadata.google.internal")
    ? Response.json({ access_token: "google-token", expires_in: 3600 })
    : new Response("{}", { status: fcmStatus }));
const fcmCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).startsWith("https://fcm.googleapis.com"));

beforeAll(async () => {
  if (existsSync(testDbPath)) unlinkSync(testDbPath);
  vi.stubEnv("DATABASE_URL", `file:${testDbPath}`);
  vi.stubEnv("VAPID_PUBLIC_KEY", "");
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  vi.stubEnv("FIREBASE_PROJECT_ID", "linkly-test");
  vi.stubGlobal("fetch", fetchMock);
  await (await import("../lib/database")).ensureSchema();
});

beforeEach(() => {
  fcmStatus = 200;
  fetchMock.mockClear();
  sendNotification.mockClear();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  const { prisma } = await import("../lib/prisma");
  await prisma.$disconnect();
  for (const suffix of ["", "-journal", "-wal", "-shm"]) if (existsSync(`${testDbPath}${suffix}`)) unlinkSync(`${testDbPath}${suffix}`);
});

const subscribe = async (fcmToken: string) =>
  (await import("../app/api/push/subscribe/route")).POST(new Request("http://localhost/api/push/subscribe", { method: "POST", body: JSON.stringify({ fcmToken }) }));

describe("notifications for the Android app", () => {
  it("refuses a malformed device token", async () => {
    expect((await subscribe("../bad token")).status).toBe(400);
  });

  it("registers the device and sends through Firebase, without the browser keys", async () => {
    const { notifyTenant, saveSubscription } = await import("../lib/push-notifications");
    expect((await subscribe(token)).status).toBe(200);
    await saveSubscription("u-2", "t-1", { endpoint: "https://push.example/browser", keys: { p256dh: "a", auth: "b" } });

    await notifyTenant("t-1", payload);

    expect(sendNotification).not.toHaveBeenCalled();
    expect(fcmCalls()).toHaveLength(1);
    const [url, init] = fcmCalls()[0];
    expect(url).toBe("https://fcm.googleapis.com/v1/projects/linkly-test/messages:send");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer google-token" });
    expect(JSON.parse(String(init?.body)).message).toMatchObject({
      token,
      notification: { title: "عميل", body: "مرحبا" },
      data: { tag: "conversation-1" },
      android: { priority: "HIGH", notification: { channel_id: "messages", tag: "conversation-1" } }
    });
  });

  it("shortens a long message to fit the push services' size limit, without breaking an emoji", async () => {
    const { sendTestPush } = await import("../lib/push-notifications");
    await sendTestPush("u-1", { ...payload, body: "😀".repeat(3000) });
    const body = String(fcmCalls()[0][1]?.body);
    expect(Buffer.byteLength(body)).toBeLessThan(4096);
    expect(JSON.parse(body).message.notification.body).toBe("😀".repeat(500));
  });

  it("sends nothing to a disabled account, and again once it is enabled", async () => {
    const { prisma } = await import("../lib/prisma");
    const { notifyTenant, notifyUsers, saveSubscription } = await import("../lib/push-notifications");
    await prisma.userAccount.create({ data: { id: "u-off", tenantId: "t-off", email: "off@example.test", name: "موظف", role: "موظف", passwordHash: "x", disabled: 1, createdAt: "" } });
    await saveSubscription("u-off", "t-off", { endpoint: `fcm:${token}-off`, keys: { p256dh: "", auth: "" } });

    await notifyTenant("t-off", payload);
    await notifyUsers(["u-off"], payload);
    expect(fcmCalls()).toHaveLength(0);

    await prisma.userAccount.update({ where: { id: "u-off" }, data: { disabled: 0 } });
    await notifyTenant("t-off", payload);
    expect(fcmCalls()).toHaveLength(1);
  });

  it("forgets the devices of an employee removed from the workspace, and keeps those in another workspace", async () => {
    const { prisma } = await import("../lib/prisma");
    const { saveSubscription } = await import("../lib/push-notifications");
    const { removeEmployee } = await import("../lib/employee-removal");
    await prisma.userAccount.create({ data: { id: "u-left", tenantId: "t-a", email: "left@example.test", name: "سارة", role: "موظف", passwordHash: "x", createdAt: "" } });
    for (const tenantId of ["t-a", "t-b"]) {
      await prisma.employee.create({ data: { id: `e-${tenantId}`, tenantId, userId: "u-left", name: "سارة", email: "left@example.test", role: "موظف", status: "نشط", permissions: "", initial: "س" } });
      await saveSubscription("u-left", tenantId, { endpoint: `fcm:${token}-${tenantId}`, keys: { p256dh: "", auth: "" } });
    }

    expect(await removeEmployee({ tenantId: "t-a", employeeId: "e-t-a", reassignToId: "", actorEmail: "owner@example.test" })).toMatchObject({ ok: true });
    expect((await prisma.pushSubscription.findMany({ where: { userId: "u-left" } })).map((row) => row.tenantId)).toEqual(["t-b"]);
  });

  it("keeps the device after a temporary failure and drops it once the app is removed", async () => {
    const { sendTestPush } = await import("../lib/push-notifications");
    fcmStatus = 503;
    expect(await sendTestPush("u-1", payload)).toMatchObject({ devices: 1, failed: 1 });
    fcmStatus = 404;
    expect(await sendTestPush("u-1", payload)).toMatchObject({ devices: 1, gone: 1 });
    expect(await sendTestPush("u-1", payload)).toMatchObject({ devices: 0 });
  });
});
