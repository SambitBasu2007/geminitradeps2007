import { beforeEach, describe, expect, it, vi } from "vitest";
import { chartResult, failed } from "./helpers/charts.js";

const y = vi.hoisted(() => ({ fetchMany: vi.fn(), fetchSparkMany: vi.fn() }));
vi.mock("../lib/yahoo.js", () => ({
  fetchMany: y.fetchMany,
  fetchSparkMany: y.fetchSparkMany,
}));

import { scanUniverse } from "../lib/scan.js";

const SYMBOLS = ["LIQ.NS", "THIN.NS", "UNKNOWN-LIQ.NS"];

function sparkSeries(
  symbol: string,
  regularMarketPrice?: number,
  regularMarketVolume?: number,
) {
  return {
    symbol,
    gmtoffset: 19_800,
    t: [1_760_000_000, 1_760_086_400, 1_760_172_800],
    c: [98, 100, 102],
    regularMarketPrice,
    regularMarketVolume,
  };
}

beforeEach(() => {
  y.fetchMany.mockReset();
  y.fetchSparkMany.mockReset();
});

describe("scanUniverse Nifty 500", () => {
  it("excludes symbols with a confirmed low traded value", async () => {
    y.fetchSparkMany.mockResolvedValue({
      series: {
        "LIQ.NS": sparkSeries("LIQ.NS", 100, 1_000),
        "THIN.NS": sparkSeries("THIN.NS", 100, 10),
        "UNKNOWN-LIQ.NS": sparkSeries("UNKNOWN-LIQ.NS"),
      },
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 102, "2026-12-10")),
    );

    const result = await scanUniverse({
      universe: "nifty500",
      symbols: SYMBOLS,
      budgetMs: 1_000,
      minTradedValue: 50_000,
    });

    expect(y.fetchMany).toHaveBeenCalledWith(
      ["LIQ.NS", "UNKNOWN-LIQ.NS"],
      { range: "1y", interval: "1d" },
      expect.any(Number),
      expect.any(Number),
    );
    expect(result.ranking).toMatchObject({
      scanned: 3,
      unavailable: [],
      illiquid: 1,
      candidates: 2,
    });
    expect(result.ranking.all.map((row) => row.symbol)).toEqual(["LIQ.NS", "UNKNOWN-LIQ.NS"]);
  });

  it("still ranks stocks when the batch pass has no volume", async () => {
    // The spark endpoint often leaves regularMarketVolume out. That must not
    // empty the whole Nifty 500 report.
    const symbols = ["A.NS", "B.NS", "C.NS"];
    y.fetchSparkMany.mockResolvedValue({
      series: Object.fromEntries(symbols.map((symbol) => [symbol, sparkSeries(symbol)])),
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (requested: string[]) =>
      requested.map((symbol) => chartResult(symbol, 102, "2026-12-10")),
    );

    const result = await scanUniverse({
      universe: "nifty500",
      symbols,
      budgetMs: 1_000,
      minTradedValue: 50_000_000,
    });

    expect(result.ranking.all).toHaveLength(3);
    expect(result.ranking.scanned).toBe(3);
  });

  it("uses full-chart fallback when every spark batch fails", async () => {
    y.fetchSparkMany.mockResolvedValue({
      series: {},
      missing: SYMBOLS,
      failed: SYMBOLS,
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, "2026-12-10")),
    );

    const result = await scanUniverse({
      universe: "nifty500",
      symbols: SYMBOLS,
      budgetMs: 1_000,
      minTradedValue: 0,
    });

    expect(y.fetchMany.mock.calls[0]?.[0]).toEqual(SYMBOLS);
    expect(result.fallbackUsed).toBe(true);
    expect(result.ranking).toMatchObject({ fallbackUsed: true, scanned: 3 });
  });

  it("keeps close-only stats when a selected full chart fails", async () => {
    y.fetchSparkMany.mockResolvedValue({
      series: { "LIQ.NS": sparkSeries("LIQ.NS", 100, 1_000_000) },
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockResolvedValue([failed()]);

    const result = await scanUniverse({
      universe: "nifty500",
      symbols: ["LIQ.NS"],
      budgetMs: 1_000,
      minTradedValue: 0,
    });

    expect(result.ranking.all[0]?.stats.closeOnly).toBe(true);
    expect(result.ranking.all[0]?.stats.close).toBe(102);
  });

  it("checks no more than the clamped candidate count in the second stage", async () => {
    const symbols = Array.from({ length: 41 }, (_, i) => `S${String(i).padStart(2, "0")}.NS`);
    y.fetchSparkMany.mockResolvedValue({
      series: Object.fromEntries(
        symbols.map((symbol) => [symbol, sparkSeries(symbol, 100, 1_000)]),
      ),
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (requested: string[]) =>
      requested.map((symbol) => chartResult(symbol, 102, "2026-12-10")),
    );

    const result = await scanUniverse({
      universe: "nifty500",
      symbols,
      budgetMs: 1_000,
      candidates: 40,
      minTradedValue: 0,
    });

    expect(y.fetchMany.mock.calls[0]?.[0]).toEqual(symbols.slice(0, 40));
    expect(result.ranking.candidates).toBe(40);
    expect(result.ranking.all).toHaveLength(40);
  });
});
