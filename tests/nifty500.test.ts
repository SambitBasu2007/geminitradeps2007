import { afterEach, describe, expect, it, vi } from "vitest";
import type { Ranking, ReportContent, StockStats } from "../shared/types.js";
import { clampCandidates, isUniverse, NIFTY50, UNIVERSES } from "../lib/config.js";
import { latestByKind } from "../src/data.js";
import { illiquidLine, scanLine } from "../src/scanLine.js";
import { computeStock, computeStockFromCloses } from "../lib/indicators.js";
import { buildPrompt } from "../lib/prompts.js";
import { reportToText } from "../lib/reportText.js";
import { fetchSpark } from "../lib/yahoo.js";
import { parseRoute, scopedHash } from "../src/router.js";
import { getRecentReports } from "../src/data.js";
import { makeClient, makeState } from "./helpers/fakeSupabase.js";
import { loadWatchlist } from "../lib/db.js";
import { NIFTY500 } from "../lib/nifty500List.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("universe config", () => {
  it("recognises only the two universes and keeps the Nifty 50 cap", () => {
    expect(isUniverse("nifty50")).toBe(true);
    expect(isUniverse("nifty500")).toBe(true);
    expect(isUniverse("nifty100")).toBe(false);
    expect(isUniverse(null)).toBe(false);
    expect(UNIVERSES.nifty50.maxSymbols).toBe(60);
    expect(UNIVERSES.nifty500.twoStage).toBe(true);
  });

  describe("Nifty 500 watchlist loading", () => {
    it("falls back to the generated list on read failure and enforces the cap", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const fallback = await loadWatchlist(
        makeClient(makeState({ failWatchlist: true })),
        "nifty500",
      );
      expect(fallback).toEqual(NIFTY500);

      const oversized = Array.from({ length: 700 }, (_, i) => `S${i}.NS`);
      const capped = await loadWatchlist(
        makeClient(makeState({ watchlist: oversized })),
        "nifty500",
      );
      expect(capped).toHaveLength(600);
    });

    it("ignores a Nifty 50 copy stored in the Nifty 500 rows", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const copy = await loadWatchlist(
        makeClient(makeState({ watchlist: [...NIFTY50] })),
        "nifty500",
      );
      expect(copy).toEqual(NIFTY500);
      expect(copy).not.toEqual(NIFTY50);
    });
  });

  it("clamps the candidate count to 40-150", () => {
    expect(clampCandidates(10)).toBe(40);
    expect(clampCandidates(100)).toBe(100);
    expect(clampCandidates(999)).toBe(150);
    expect(clampCandidates(Number.NaN)).toBe(100);
  });
});

describe("computeStockFromCloses", () => {
  const closes = Array.from({ length: 60 }, (_, i) => 100 + i);

  it("matches computeStock on the shared statistics and drops volume", () => {
    const T0 = 1_760_000_000;
    const t = closes.map((_, i) => T0 + i * 86_400);
    const bars = closes.map((c, i) => ({
      t: T0 + i * 86_400,
      o: c,
      h: c,
      l: c,
      c,
      v: 1000,
    }));

    const fromCloses = computeStockFromCloses(t, closes, 19_800)!;
    const full = computeStock(bars, 19_800)!;

    expect(fromCloses.close).toBe(full.close);
    expect(fromCloses.chgPct).toBe(full.chgPct);
    expect(fromCloses.chg5Pct).toBe(full.chg5Pct);
    expect(fromCloses.rsi).toBe(full.rsi);
    expect(fromCloses.sma20).toBe(full.sma20);
    expect(fromCloses.sma50).toBe(full.sma50);
    expect(fromCloses.volX).toBeUndefined();
    expect(fromCloses.closeOnly).toBe(true);
  });

  it("drops null closes and returns null without enough prices", () => {
    expect(
      computeStockFromCloses([1, 2, 3], [100, null, 102], 19_800)?.close,
    ).toBe(102);
    expect(computeStockFromCloses([1], [100], 19_800)).toBeNull();
  });
});

describe("fetchSpark", () => {
  it("parses the batch series and marks unknown symbols as absent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            spark: {
              result: [
                {
                  symbol: "AAA.NS",
                  response: [
                    {
                      meta: {
                        gmtoffset: 19_800,
                        regularMarketPrice: 100,
                        regularMarketVolume: 2_000,
                      },
                      timestamp: [1, 2, 3],
                      indicators: { quote: [{ close: [100, null, 102] }] },
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const result = await fetchSpark(["AAA.NS", "BBB.NS"], { range: "1y", interval: "1d" });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);
    expect(result.data["AAA.NS"]?.c).toEqual([100, null, 102]);
    expect(result.data["AAA.NS"]?.regularMarketVolume).toBe(2_000);
    expect(result.data["BBB.NS"]).toBeUndefined();
  });

  it("refuses a batch above 20 symbols without a request", async () => {
    const mock = vi.fn();
    vi.stubGlobal("fetch", mock);

    const result = await fetchSpark(
      Array.from({ length: 21 }, (_, i) => `S${i}.NS`),
      { range: "1y", interval: "1d" },
    );

    expect(result.ok).toBe(false);
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("Nifty 500 report text", () => {
  it("adds the scope label and the two-stage scan line", () => {
    const ranking: Ranking = {
      all: [],
      unavailable: [],
      scanned: 487,
      weakDay: false,
      bestScore: null,
      universe: "nifty500",
      universeSize: 500,
      candidates: 100,
      illiquid: 13,
    };
    const content: ReportContent = { market: null, ranking, review: null, aiText: null };

    const text = reportToText("morning", "2026-12-10", content, "nifty500");

    expect(text.startsWith("MORNING REPORT 2026-12-10 (Nifty 500)")).toBe(true);
    expect(text).toContain("SCANNED 500 stocks: 487 ok, 0 unavailable");
    expect(text).toContain("13 below the liquidity filter. The strongest 100 were checked in full.");
  });

  it("infers the scope label and describes full-chart fallback", () => {
    const ranking: Ranking = {
      all: [],
      unavailable: ["AAA.NS"],
      scanned: 9,
      weakDay: false,
      bestScore: null,
      universe: "nifty500",
      universeSize: 10,
      illiquid: 2,
      fallbackUsed: true,
    };
    const text = reportToText("morning", "2026-12-10", {
      market: null,
      ranking,
      review: null,
      aiText: null,
    });

    expect(text).toContain("MORNING REPORT 2026-12-10 (Nifty 500)");
    expect(text).toContain("SCANNED 10 stocks: 9 ok, 1 unavailable");
    expect(text).toContain("Full charts were used for the available symbols.");
  });

  it("keeps the Nifty 50 header unchanged", () => {
    const ranking: Ranking = {
      all: [],
      unavailable: [],
      scanned: 2,
      weakDay: false,
      bestScore: null,
    };
    const stats: StockStats = { close: 1, chgPct: 0, asOf: "2026-12-10" };
    void stats;

    const text = reportToText("morning", "2026-12-10", {
      market: null,
      ranking,
      review: null,
      aiText: null,
    });
    expect(text.startsWith("MORNING REPORT 2026-12-10\n")).toBe(true);
  });
});

describe("scope routing", () => {
  it("keeps an explicit universe in scoped-page links", () => {
    expect(scopedHash("today", "nifty50")).toBe("#/today?u=nifty50");
    expect(parseRoute(scopedHash("today", "nifty50")).universe).toBe("nifty50");
  });

  it("reads the universe from the hash and falls back to Nifty 50", () => {
    expect(parseRoute("#/today?u=nifty500").universe).toBe("nifty500");
    expect(parseRoute("#/watchlist").universe).toBe("nifty50");
    expect(parseRoute("#/history?u=bogus").universe).toBe("nifty50");
    expect(parseRoute("#/history?u=nifty500").page).toBe("history");
    expect(parseRoute("#/history/abc").reportId).toBe("abc");
    expect(parseRoute("#/check?symbol=TCS.NS&u=nifty500").universe).toBe("nifty50");
    expect(parseRoute("#/settings?u=nifty500").universe).toBe("nifty50");
    expect(parseRoute("#/history/check/abc?u=nifty500").checkId).toBe("abc");
  });

  it("filters report reads by universe", async () => {
    const state = makeState({
      reports: [
        { run_date: "2026-12-10", kind: "morning", universe: "nifty50", status: "ok" },
        { run_date: "2026-12-10", kind: "morning", universe: "nifty500", status: "ok" },
      ],
    });
    const client = makeClient(state);

    const fifty = await getRecentReports(client, 10, "nifty50");
    const fiveHundred = await getRecentReports(client, 10, "nifty500");

    expect(fifty.map((report) => report.universe)).toEqual(["nifty50"]);
    expect(fiveHundred.map((report) => report.universe)).toEqual(["nifty500"]);
  });
});

describe("Nifty 500 list guard", () => {
  it("holds NSE's full list, unique, in the right shape, never a copy of Nifty 50", () => {
    // The list comes from NSE's CSV through `npm run list:500`.
    expect(NIFTY500.length).toBeGreaterThanOrEqual(400);
    expect(NIFTY500.length).toBeLessThanOrEqual(600);
    expect(new Set(NIFTY500).size).toBe(NIFTY500.length);
    expect(NIFTY500).not.toEqual(NIFTY50);
    expect(NIFTY500.every((symbol) => symbol.endsWith(".NS"))).toBe(true);
  });
});

describe("Nifty 500 scan line", () => {
  const ranking: Ranking = {
    all: [],
    unavailable: [],
    scanned: 487,
    weakDay: false,
    bestScore: 40,
    universe: "nifty500",
    universeSize: 500,
    candidates: 100,
    illiquid: 13,
  };

  it("prints the real counts and the liquidity line", () => {
    expect(scanLine(ranking, "nifty500")).toEqual({
      main: "Scanned 487 of 500 stocks. The strongest 100 were checked in full.",
      note: "The first pass uses closing prices only; volume is checked for the strongest 100.",
    });
    expect(illiquidLine(ranking)).toBe("13 stocks below the liquidity filter were not ranked.");
  });

  it("never prints 0 of 0 and says nothing for Nifty 50", () => {
    expect(
      scanLine({ ...ranking, scanned: 0, universeSize: 0, candidates: undefined }, "nifty500"),
    ).toBeNull();
    expect(scanLine({ ...ranking, universeSize: 0 }, "nifty500")).toBeNull();
    expect(scanLine({ ...ranking, candidates: undefined }, "nifty500")).toBeNull();
    expect(scanLine({ ...ranking, universe: "nifty50" }, "nifty50")).toBeNull();
    expect(illiquidLine({ ...ranking, illiquid: 0 })).toBeNull();
  });

  it("describes the full-chart fallback", () => {
    expect(scanLine({ ...ranking, fallbackUsed: true }, "nifty500")?.main).toContain(
      "Full daily charts were used",
    );
  });
});

describe("Today report choice", () => {
  const row = (kind: string, run_date: string, status: string) => ({ kind, run_date, status });

  it("prefers the newest complete report of each kind", () => {
    const picked = latestByKind([
      row("morning", "2026-12-12", "skipped"),
      row("morning", "2026-12-11", "ok"),
      row("evening", "2026-12-13", "failed"),
      row("evening", "2026-12-12", "partial"),
    ]);

    expect(picked.morning?.run_date).toBe("2026-12-11");
    expect(picked.evening?.run_date).toBe("2026-12-12");
  });

  it("falls back to the newest failed or skipped report so the reason stays visible", () => {
    const picked = latestByKind([row("evening", "2026-12-13", "failed")]);

    expect(picked.evening?.status).toBe("failed");
    expect(picked.morning).toBeNull();
  });
});

describe("Nifty 500 prompt", () => {
  it("asks the morning cautions section to explain the candidate limit", () => {
    expect(buildPrompt("morning", "{}", "nifty500")).toContain(
      "mention that only the strongest candidates were checked in full",
    );
  });
});
