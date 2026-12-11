import { describe, expect, it } from "vitest";
import type { StockStats } from "../shared/types.js";
import { scoreStock } from "../lib/score.js";

const AS_OF = "2026-10-19";

function stats(overrides: Partial<StockStats>): StockStats {
  return { close: 100, chgPct: 0, asOf: AS_OF, ...overrides };
}

describe("scoreStock", () => {
  it("scores a perfect setup 100", () => {
    const result = scoreStock(
      stats({
        close: 120,
        chgPct: 1.5,
        volX: 2,
        rsi: 62,
        sma20: 110,
        sma50: 105,
        sma200: 100,
        fromHigh20: 0.5,
      }),
    );

    expect(result.score).toBe(100);
    expect(result.why).toEqual([
      "above 20d avg",
      "20d > 50d avg",
      "above 200d avg",
      "RSI 62",
      "at 20d high",
      "vol 2.0x",
    ]);
  });

  it("scores a bad setup 0", () => {
    const result = scoreStock(
      stats({
        close: 90,
        chgPct: -2,
        volX: 0.5,
        rsi: 40,
        sma20: 100,
        sma50: 105,
        sma200: 110,
        fromHigh20: 12,
      }),
    );

    expect(result.score).toBe(0);
    expect(result.why).toEqual([]);
  });

  it("scores partial data 10 and earns nothing for missing indicators", () => {
    const result = scoreStock(stats({ close: 101, chgPct: -0.5, sma20: 100 }));

    expect(result.score).toBe(10);
    expect(result.why).toEqual(["above 20d avg"]);
  });

  it("marks a day above 3 percent as extended and scores 95", () => {
    const result = scoreStock(
      stats({
        close: 120,
        chgPct: 4,
        volX: 2,
        rsi: 62,
        sma20: 110,
        sma50: 105,
        sma200: 100,
        fromHigh20: 0.5,
      }),
    );

    expect(result.score).toBe(95);
    expect(result.why).toContain("extended today");
  });

  it("gives 12 points for the RSI margin cases", () => {
    const low = scoreStock(stats({ chgPct: -1, rsi: 52 }));
    const high = scoreStock(stats({ chgPct: -1, rsi: 73 }));

    expect(low.score).toBe(12);
    expect(high.score).toBe(12);
    expect(low.why).toEqual(["RSI 52"]);
    expect(high.why).toEqual(["RSI 73"]);
  });

  it("gives 8 points for volume from 1.2x and 4 points for a flat open", () => {
    expect(scoreStock(stats({ chgPct: -1, volX: 1.3 })).score).toBe(8);
    expect(scoreStock(stats({ chgPct: 0.1 })).score).toBe(4);
  });
});
