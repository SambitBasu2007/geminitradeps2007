import { describe, expect, it } from "vitest";
import type { IndexQuote, Review, StockStats } from "../shared/types.js";
import { NIFTY50 } from "../lib/config.js";
import { computeStock, computeStockFromCloses } from "../lib/indicators.js";
import { buildInsights } from "../lib/insights.js";
import { NIFTY500 } from "../lib/nifty500List.js";
import { marketMood, niftyRange, openingHint, pivotLevels, trackRecord } from "../lib/outlook.js";
import { SECTORS } from "../lib/sectors.js";
import { scoreBand } from "../src/stockTable.js";

const stat = (chgPct: number, extra: Partial<StockStats> = {}): StockStats => ({
  close: 100, chgPct, sma20: 90, rsi: 50, asOf: "2026-12-14", ...extra,
});
const quote = (symbol: string, close: number, chgPct: number, asOf = "2026-12-14"): IndexQuote => ({
  name: symbol, symbol, close, chgPct, asOf,
});

describe("buildInsights", () => {
  const sector: Record<string, string> = { A: "Power", B: "Power", C: "Realty", D: "Realty", E: "Alone" };
  const insights = buildInsights(
    { A: stat(2), B: stat(1), C: stat(-3, { rsi: 25, sma20: 110 }), D: stat(0), E: stat(9), X: null, OLD: stat(50, { asOf: "2026-12-11" }) },
    (symbol) => sector[symbol],
  )!;

  it("counts only stocks from the latest session", () => {
    expect(insights).toMatchObject({ total: 5, up: 3, down: 1, avgChgPct: 1.8, above20: 80, oversold: 1 });
    expect(insights.gainers.map((row) => row.symbol)).toEqual(["E", "A", "B"]);
    expect(insights.losers).toEqual([{ symbol: "C", value: -3 }]);
  });

  it("ranks sectors and leaves out a sector with one stock", () => {
    expect(insights.sectors.map((row) => [row.name, row.avgChgPct])).toEqual([["Power", 1.5], ["Realty", -1.5]]);
  });

  it("returns null without data", () => expect(buildInsights({ A: null })).toBeNull());
});

it("has an NSE sector for every Nifty 500 stock and nearly every Nifty 50 one", () => {
  expect(NIFTY500.filter((symbol) => !SECTORS[symbol])).toEqual([]);
  expect(NIFTY50.filter((symbol) => !SECTORS[symbol]).length).toBeLessThanOrEqual(2);
});

describe("outlook figures", () => {
  it("turns India VIX into a one-day range", () => {
    const range = niftyRange([quote("^NSEI", 25_000, 0), quote("^INDIAVIX", 15.8745, 0)])!;
    expect(range).toEqual({ low: 24_750, high: 25_250, movePct: 1 });
    expect(niftyRange([quote("^NSEI", 25_000, 0)])).toBeNull();
  });

  it("gives an opening hint only after a real US move", () => {
    expect(openingHint([quote("^GSPC", 1, 0.5)])).toBe("higher");
    expect(openingHint([quote("^GSPC", 1, -0.5)])).toBe("lower");
    expect(openingHint([quote("^GSPC", 1, 0.1)])).toBeNull();
  });

  it("computes pivots and refuses missing figures", () => {
    expect(pivotLevels(110, 90, 100)).toEqual({ support: 90, pivot: 100, resistance: 110 });
    expect(pivotLevels(undefined, 90, 100)).toBeNull();
  });

  it("calls mood strong or weak only when both breadth measures agree", () => {
    const base = buildInsights({ A: stat(1) })!;
    expect(marketMood({ ...base, total: 10, up: 7, above20: 70 })).toBe("Strong");
    expect(marketMood({ ...base, total: 10, up: 3, above20: 30 })).toBe("Weak");
    expect(marketMood({ ...base, total: 10, up: 7, above20: 30 })).toBe("Mixed");
  });

  it("scores past reports and skips a gap between evenings", () => {
    const review = (top: number, nifty: number) =>
      ({ topAvgChangePct: top, niftyChangePct: nifty }) as Review;
    const vix = quote("^INDIAVIX", 15.8745, 0);
    const record = trackRecord([
      { run_date: "2026-12-16", market: [quote("^NSEI", 30_000, 1, "2026-12-16"), vix], review: null },
      { run_date: "2026-12-11", market: [quote("^NSEI", 25_500, 2, "2026-12-11"), vix], review: review(1, 2) },
      { run_date: "2026-12-10", market: [quote("^NSEI", 25_000, 0.4, "2026-12-10"), vix], review: review(1, 0.4) },
      { run_date: "2026-12-09", market: [quote("^NSEI", 24_900.4, 0, "2026-12-09"), vix], review: null },
    ]);
    expect(record).toEqual({ reviews: 2, beatNifty: 1, avgEdgePct: -0.2, ranges: 2, insideRange: 1 });
  });
});

it("adds the day's range and ATR, but not to a close-only scan", () => {
  const bars = Array.from({ length: 20 }, (_, i) => ({ t: 1_765_000_000 + i * 86_400, o: 100, h: 103, l: 99, c: 100, v: 1 }));
  expect(computeStock(bars)).toMatchObject({ high: 103, low: 99, atr14: 4 });
  const closes = computeStockFromCloses(bars.map((bar) => bar.t), bars.map((bar) => bar.c))!;
  expect(closes.atr14).toBeUndefined();
  expect(closes.high).toBeUndefined();
});

it("bands scores", () => {
  expect([70, 69, 59, 49].map(scoreBand)).toEqual(["high", "good", "mid", "low"]);
});
