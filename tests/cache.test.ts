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

  it("keeps a non-persisted value in memory only", async () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
        key: (index: number) => Array.from(store.keys())[index] ?? null,
        get length() {
          return store.size;
        },
      },
    });
    const load = vi.fn().mockResolvedValue("value");

    await cached("cache-test:memory", 10_000, load, { persist: false });
    await cached("cache-test:memory", 10_000, load, { persist: false });

    expect(store.size).toBe(0);
    expect(load).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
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
