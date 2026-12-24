import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../lib/prisma", () => ({ prisma: {} }));
vi.mock("../lib/secret-storage", () => ({ decryptSecret: (value: string) => value, encryptSecret: (value: string) => value }));
vi.mock("../lib/database", () => ({ getIntegrationSettings: async () => settings.value }));

import { forgetLinkedinNames, withLinkedinNames } from "../lib/linkedin-names";

const member = (id: string) => ({ channel: "linkedin" as const, phone: `urn:li:person:${id}`, customer: `LinkedIn ${id.slice(-4)}`, initial: "L" });
const people = (answers: Record<string, unknown>, status = 200) => {
  const fn = vi.fn(async (input: string | URL) => new Response(JSON.stringify(answers[String(input).match(/id:([\w-]+)/)![1]] ?? {}), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
};

beforeEach(() => {
  forgetLinkedinNames();
  settings.value = { id: "s", tenantId: "t", status: "connected", accessToken: "tok", linkedinTokenExpiresAt: new Date(Date.now() + 9e8).toISOString() };
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("LinkedIn commenters' names", () => {
  it("shows the real name, asks once, and leaves other channels alone", async () => {
    const fetchMock = people({ Abc123: { localizedFirstName: "سارة", localizedLastName: "العتيبي" } });
    const whatsapp = { channel: "whatsapp" as const, phone: "966500000000", customer: "خالد", initial: "خ" };
    const list = [member("Abc123"), whatsapp];
    expect(await withLinkedinNames("t", list)).toEqual([{ ...member("Abc123"), customer: "سارة العتيبي", initial: "س" }, whatsapp]);
    await withLinkedinNames("t", list);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.linkedin.com/v2/people/(id:Abc123)");
    // The stored row's object is not changed: the name must never be written back.
    expect(list[0].customer).toBe("LinkedIn c123");
  });

  it("asks again within LinkedIn's 24 hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    settings.value.linkedinTokenExpiresAt = new Date(Date.now() + 9e9).toISOString();
    const fetchMock = people({ a: { localizedFirstName: "Ali" } });
    await withLinkedinNames("t", [member("a")]);
    vi.setSystemTime(Date.now() + 23 * 3_600_000);
    await withLinkedinNames("t", [member("a")]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the neutral name for a private member or a refusal, without asking on every poll", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const hidden = people({ p: { localizedFirstName: "private", localizedLastName: "private" } });
    expect((await withLinkedinNames("t", [member("p")]))[0].customer).toBe("LinkedIn p");
    await withLinkedinNames("t", [member("p")]);
    expect(hidden).toHaveBeenCalledTimes(1);
    const refused = people({}, 403);
    expect((await withLinkedinNames("t", [member("r")]))[0].customer).toBe("LinkedIn r");
    await withLinkedinNames("t", [member("r")]);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("does not hold the inbox when LinkedIn is slow, and calls nothing when disconnected", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
    const started = Date.now();
    expect((await withLinkedinNames("slow", [member("a")]))[0].customer).toBe("LinkedIn a");
    expect(Date.now() - started).toBeLessThan(3_500);
    const fetchMock = people({});
    settings.value.status = "pending";
    await withLinkedinNames("off", [member("a")]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
