import { describe, expect, it, vi } from "vitest";
import { UPDATE_EVERY_MS, keepServiceWorkerFresh } from "../app/dashboard/service-worker-refresh";

function setup() {
  let listener: (() => void) | null = null;
  const page = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, next: () => void) => { listener = next; },
    removeEventListener: () => { listener = null; }
  };
  const update = vi.fn(async () => undefined);
  const workers = { getRegistration: vi.fn(async () => ({ update })) };
  const clock = { at: 0 };
  const stop = keepServiceWorkerFresh(page as never, workers, () => clock.at);
  const show = async (state: DocumentVisibilityState = "visible") => { page.visibilityState = state; listener?.(); await new Promise((r) => setTimeout(r)); };
  return { update, workers, clock, stop, show };
}

describe("keepServiceWorkerFresh", () => {
  it("checks when the dashboard opens and again each time it comes back to the front", async () => {
    const { update, clock, show } = setup();
    await show("hidden");
    expect(update).toHaveBeenCalledTimes(1);
    clock.at = UPDATE_EVERY_MS;
    await show();
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("does not check more than once a minute, nor while hidden", async () => {
    const { update, clock, show } = setup();
    await show();
    clock.at = UPDATE_EVERY_MS * 5;
    await show("hidden");
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("tries again right away after a failed check", async () => {
    const { update, clock, show } = setup();
    await show("hidden");
    update.mockRejectedValueOnce(new Error("offline"));
    clock.at = UPDATE_EVERY_MS;
    await show();
    await show();
    expect(update).toHaveBeenCalledTimes(3);
  });

  it("stops listening when the dashboard closes", async () => {
    const { update, clock, stop, show } = setup();
    await show("hidden");
    stop();
    clock.at = UPDATE_EVERY_MS;
    await show();
    expect(update).toHaveBeenCalledTimes(1);
  });
});
