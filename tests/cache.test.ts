import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cached, invalidateCache } from "../src/cache.js";

describe("short-lived cache", () => {
  beforeEach(() => {
    invalidateCache("cache-test:");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reuses a successful value until its TTL expires", async () => {
    vi.useFakeTimers();
    const load = vi.fn().mockResolvedValue(["morning-report"]);

    await expect(cached("cache-test:reports", 1_000, load)).resolves.toEqual(["morning-report"]);
    await expect(cached("cache-test:reports", 1_000, load)).resolves.toEqual(["morning-report"]);
    expect(load).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1_000);
    await expect(cached("cache-test:reports", 1_000, load)).resolves.toEqual(["morning-report"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not cache failed loads", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("network error")).mockResolvedValue("ok");

    await expect(cached("cache-test:failure", 1_000, load)).rejects.toThrow("network error");
    await expect(cached("cache-test:failure", 1_000, load)).resolves.toBe("ok");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("invalidates only matching keys", async () => {
    const target = vi.fn().mockResolvedValue("value");
    const other = vi.fn().mockResolvedValue("other");
    await cached("cache-test:target", 10_000, target);
    await cached("other:target", 10_000, other);

    invalidateCache("cache-test:");

    await cached("cache-test:target", 10_000, target);
    await cached("other:target", 10_000, other);
    expect(target).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(1);
  });
});
