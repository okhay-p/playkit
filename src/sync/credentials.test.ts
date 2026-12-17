import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GuestOwnership } from "./credentials";

const key = "test-guest";
const owners: GuestOwnership[] = [];
function tab() {
  const owner = new GuestOwnership(key);
  owners.push(owner);
  return owner;
}
beforeEach(() => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", {});
  vi.stubGlobal("sessionStorage", { getItem: vi.fn(), removeItem: vi.fn() });
});
afterEach(() => {
  for (const owner of owners.splice(0)) owner.release();
  vi.unstubAllGlobals();
});

it("reclaims the durable guest after pagehide without Web Locks", async () => {
  const first = tab();
  await first.fresh("saved");
  expect(first.storage).toBe(localStorage);
  window.dispatchEvent(new Event("pagehide"));
  const reload = tab();
  expect(await reload.acquire("saved")).toBe(true);
  expect(reload.storage).toBe(localStorage);
});

it("isolates a second tab and rejects its duplicated session credential without Web Locks", async () => {
  await tab().fresh("first");
  const second = tab();
  expect(await second.acquire("first")).toBe(false);
  await second.fresh("second");
  expect(second.storage).toBe(sessionStorage);
  vi.mocked(sessionStorage.getItem).mockReturnValue("cloned");
  const duplicate = tab();
  expect(await duplicate.acquire("second")).toBe(false);
  second.release();
  expect(await duplicate.acquire("second")).toBe(true);
  expect(duplicate.storage).toBe(sessionStorage);
});

it("elects one owner when two tabs race to restore the same guest", async () => {
  const results = await Promise.all([
    tab().acquire("same"),
    tab().acquire("same"),
  ]);
  expect(results.sort()).toEqual([false, true]);
});

it("falls back cleanly when both Web Locks and BroadcastChannel are unavailable", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  const first = tab();
  await first.fresh("no-bc");
  expect(first.storage).toBe(localStorage);
  expect(await tab().acquire("no-bc")).toBe(false);
  window.dispatchEvent(new Event("pagehide"));
  const reload = tab();
  expect(await reload.acquire("no-bc")).toBe(true);
  expect(reload.storage).toBe(localStorage);

  // Also works without throwing when localStorage getter itself throws.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("Blocked", "SecurityError");
    },
  });
  const mem = tab();
  await mem.fresh("mem-only");
  expect(await tab().acquire("mem-only")).toBe(false);
  mem.release();
  expect(await tab().acquire("mem-only")).toBe(true);
});

it("fails acquire cleanly if peer ownership is denied during the slot probe", async () => {
  vi.useFakeTimers();
  try {
    const probeChannel = new BroadcastChannel("playkit-peer:mid-deny");
    let capturedNonce: string | undefined;
    probeChannel.onmessage = ({ data }) => {
      if (data.probe) capturedNonce = data.probe;
    };
    const lost = vi.fn();
    const pending = tab().acquire("mid-deny", false, lost);
    // Let the peer probe finish (200ms), then deny while the slot probe is still pending.
    await vi.advanceTimersByTimeAsync(210);
    expect(capturedNonce).toBeTruthy();
    probeChannel.postMessage({ denied: capturedNonce });
    await vi.advanceTimersByTimeAsync(250);
    expect(await pending).toBe(false);
    expect(lost).not.toHaveBeenCalled();
    probeChannel.close();
  } finally {
    vi.useRealTimers();
  }
});

it("revokes ownership via onLost if a delayed BroadcastChannel denial arrives after 200ms", async () => {
  vi.useFakeTimers();
  try {
    const probeChannel = new BroadcastChannel("playkit-peer:late-deny");
    let capturedNonce: string | undefined;
    probeChannel.onmessage = ({ data }) => {
      if (data.probe) capturedNonce = data.probe;
    };
    const lost = vi.fn();
    const contender = tab();
    const pending = contender.acquire("late-deny", false, lost);
    await vi.advanceTimersByTimeAsync(250);
    await vi.advanceTimersByTimeAsync(250);
    expect(await pending).toBe(true);
    expect(capturedNonce).toBeTruthy();
    expect(lost).not.toHaveBeenCalled();

    probeChannel.postMessage({ denied: capturedNonce });
    await vi.advanceTimersByTimeAsync(10);
    expect(lost).toHaveBeenCalledTimes(1);
    probeChannel.close();
  } finally {
    vi.useRealTimers();
  }
});
