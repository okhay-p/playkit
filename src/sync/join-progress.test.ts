import { afterEach, expect, it, vi } from "vitest";
import { JoinProgress } from "./join-progress";

afterEach(() => {
  vi.useRealTimers();
});

it("requires the current receipt and separates delivery and approval deadlines", () => {
  vi.useFakeTimers();
  const publish = vi.fn();
  const progress = new JoinProgress(publish);
  progress.connect();
  expect(publish).toHaveBeenLastCalledWith("connecting");
  vi.advanceTimersByTime(20000);
  progress.disconnected();
  vi.advanceTimersByTime(10000);
  expect(publish).toHaveBeenLastCalledWith("delivery-timeout");
  progress.roster();
  expect(publish).toHaveBeenLastCalledWith("choosing");
  const old = progress.send();
  const current = progress.send();
  progress.receipt(old);
  progress.roster();
  expect(publish).toHaveBeenLastCalledWith("sending");
  vi.advanceTimersByTime(10000);
  expect(progress.replay()).toBe(current);
  vi.advanceTimersByTime(5000);
  expect(publish).toHaveBeenLastCalledWith("delivery-timeout");
  progress.receipt(current);
  progress.roster();
  expect(publish).toHaveBeenLastCalledWith("delivered");
  vi.advanceTimersByTime(30000);
  progress.receipt(current);
  vi.advanceTimersByTime(30000);
  expect(publish).toHaveBeenLastCalledWith("approval-timeout");
  const retry = progress.send();
  progress.reset();
  progress.receipt(retry);
  vi.runAllTimers();
  expect(publish).toHaveBeenLastCalledWith("sending");
});

it("a rejected seat cancels the approval deadline and ignores late receipts", () => {
  vi.useFakeTimers();
  const publish = vi.fn();
  const progress = new JoinProgress(publish);
  const id = progress.send();
  progress.receipt(id);
  progress.roster(true);
  progress.receipt(id);
  vi.runAllTimers();
  expect(publish).toHaveBeenLastCalledWith("choosing");
});
