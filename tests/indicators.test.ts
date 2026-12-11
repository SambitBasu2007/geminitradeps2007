import { describe, expect, it } from "vitest";
import type { Bar } from "../shared/types.js";
import { computeStock, rsi14, sma } from "../lib/indicators.js";
import { scoreStock } from "../lib/score.js";

const T0 = 1_760_000_000;

function makeBars(closes: number[], volumes?: number[]): Bar[] {
  return closes.map((c, i) => ({
    t: T0 + i * 86_400,
    o: c,
    h: c + 1,
    l: c - 1,
    c,
    v: volumes?.[i] ?? 1000,
  }));
}

describe("rsi14", () => {
  it("needs 15 closes", () => {
    expect(rsi14(Array.from({ length: 14 }, (_, i) => i + 1))).toBeUndefined();
  });

  it("returns 100 when every change is a gain", () => {
    expect(rsi14(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(100);
  });

  it("returns 50 for a flat series", () => {
    expect(rsi14(new Array<number>(20).fill(100))).toBe(50);
  });

  it("returns 50 for equal gains and losses", () => {
    const closes = [10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10, 11, 10];
    expect(rsi14(closes)).toBe(50);
  });
});

describe("sma", () => {
  it("averages the last n values", () => {
    expect(sma([1, 2, 3, 4], 2)).toBe(3.5);
    expect(sma([5, 6, 7], 3)).toBe(6);
  });

  it("is undefined without enough values", () => {
    expect(sma([1], 5)).toBeUndefined();
    expect(sma([1, 2], 0)).toBeUndefined();
  });
});

describe("computeStock", () => {
  it("reports plain averages and RSI 100 for 250 rising bars", () => {
    const stats = computeStock(makeBars(Array.from({ length: 250 }, (_, i) => i + 1)));

    expect(stats).not.toBeNull();
    expect(stats!.close).toBe(250);
    expect(stats!.chgPct).toBe(0.4);
    expect(stats!.chg5Pct).toBe(2.04);
    expect(stats!.volX).toBe(1);
    expect(stats!.rsi).toBe(100);
    expect(stats!.sma20).toBe(240.5);
    expect(stats!.sma50).toBe(225.5);
    expect(stats!.sma200).toBe(150.5);
    expect(stats!.fromHigh20).toBe(0.4);
    expect(scoreStock(stats!).score).toBe(60);
  });

  it("drops bars without a close", () => {
    const bars: Bar[] = [
      { t: T0, o: 100, h: 101, l: 99, c: 100, v: 500 },
      { t: T0 + 86_400, o: 101, h: 102, l: 100, c: Number.NaN, v: 500 },
      { t: T0 + 2 * 86_400, o: 102, h: 103, l: 101, c: 102, v: 500 },
      { t: T0 + 3 * 86_400, o: 103, h: 104, l: 102, c: 103, v: 500 },
    ];
    const stats = computeStock(bars);

    expect(stats).not.toBeNull();
    expect(stats!.close).toBe(103);
    expect(stats!.chgPct).toBe(0.98);
  });

  it("returns null for fewer than two bars or a non-positive previous close", () => {
    expect(computeStock(makeBars([100]))).toBeNull();
    expect(computeStock(makeBars([0, 100]))).toBeNull();
  });

  it("uses the supplied offset for asOf", () => {
    const bars: Bar[] = [
      { t: 1_760_000_000, o: 100, h: 101, l: 99, c: 100, v: 500 },
      { t: 1_760_086_400, o: 101, h: 102, l: 100, c: 101, v: 500 },
    ];
    expect(computeStock(bars, 19_800)!.asOf).toBe("2025-10-10");
    expect(computeStock(bars, -14_400)!.asOf).toBe("2025-10-10");
  });
});
