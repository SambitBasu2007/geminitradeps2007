import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ranking } from "../shared/types.js";
import { NSE_HOLIDAYS } from "../lib/holidaysData.js";
import { chartResult, failed, stats } from "./helpers/charts.js";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";

const h = vi.hoisted(() => ({ client: null as unknown, emptyWatchlist: false }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return {
    ...actual,
    serviceClient: () => h.client,
    // The built-in Nifty 500 list is real, so emptiness is forced here.
    loadWatchlist: (...args: Parameters<typeof actual.loadWatchlist>) =>
      h.emptyWatchlist ? Promise.resolve<string[]>([]) : actual.loadWatchlist(...args),
  };
});

const y = vi.hoisted(() => ({ fetchMany: vi.fn(), fetchSparkMany: vi.fn() }));
vi.mock("../lib/yahoo.js", () => ({
  fetchMany: y.fetchMany,
  fetchSparkMany: y.fetchSparkMany,
}));

const g = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("../lib/gemini.js", () => ({ generateText: g.generateText }));

import { clearAppSettingsCache, clearUniverseSettingsCache } from "../lib/appSettings.js";
import { runReport } from "../lib/runReport.js";

const DATE = "2026-12-10";
const MORNING_NOW = Date.UTC(2026, 11, 10, 3, 0); // 08:30 IST
const EVENING_NOW = Date.UTC(2026, 11, 10, 12, 0); // 17:30 IST

let state: FakeState;

/** A Nifty 500 sized list that clears the 400-symbol guard. */
function bigNifty500(): string[] {
  return Array.from({ length: 450 }, (_, i) => `S${i}.NS`);
}

function seedRanking(): Ranking {
  return {
    all: [
      {
        rank: 1,
        symbol: "AAA.NS",
        score: 90,
        stats: stats("AAA.NS", 100, DATE),
        why: ["above 20d avg"],
      },
    ],
    unavailable: [],
    scanned: 2,
    weakDay: false,
    bestScore: 90,
  };
}

beforeEach(() => {
  h.emptyWatchlist = false;
  clearAppSettingsCache();
  clearUniverseSettingsCache();
  state = makeState({ watchlist: ["AAA.NS", "BBB.NS"] });
  h.client = makeClient(state);
  y.fetchMany.mockReset();
  y.fetchSparkMany.mockReset();
  g.generateText.mockReset();
  g.generateText.mockResolvedValue({ ok: true, data: "ai note" });
});

afterEach(() => {
  NSE_HOLIDAYS.length = 0;
  vi.unstubAllEnvs();
});

describe("runReport", () => {
  it("skips a weekend without writing a row, fetching or calling Gemini", async () => {
    const result = await runReport("morning", { now: Date.UTC(2026, 11, 12, 3, 0) });

    expect(result).toEqual({ skipped: "weekend" });
    expect(state.reports).toEqual([]);
    expect(y.fetchMany).not.toHaveBeenCalled();
    expect(g.generateText).not.toHaveBeenCalled();
  });

  it("skips an NSE holiday", async () => {
    NSE_HOLIDAYS.push("2026-12-14");

    const result = await runReport("morning", { now: Date.UTC(2026, 11, 14, 3, 0) });

    expect(result).toMatchObject({ status: "skipped" });
    expect(state.reports[0]).toMatchObject({ note: "NSE holiday" });
    expect(g.generateText).not.toHaveBeenCalled();
  });

  it("does nothing when the day is already ok, unless forced", async () => {
    state.reports.push({
      run_date: DATE,
      kind: "morning",
      status: "ok",
      ranking: {
        all: seedRanking().all,
        scanned: 2,
        universe: "nifty50",
        universeSize: 2,
      },
    });
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    await expect(runReport("morning", { now: MORNING_NOW })).resolves.toEqual({
      skipped: "already done",
    });
    expect(y.fetchMany).not.toHaveBeenCalled();

    const forced = await runReport("morning", { now: MORNING_NOW, force: true });
    expect(forced).toMatchObject({ status: "ok", runDate: DATE });
    expect(y.fetchMany).toHaveBeenCalledTimes(1);
  });

  it("retries a same-day Nifty 500 report marked complete with an empty scan", async () => {
    state.watchlist = bigNifty500();
    state.reports.push({
      run_date: DATE,
      kind: "morning",
      universe: "nifty500",
      status: "ok",
      ranking: {
        all: [],
        scanned: 0,
        universe: "nifty500",
        universeSize: 0,
        candidates: 0,
      },
    });
    const first = Math.floor(Date.parse(`${DATE}T10:00:00+05:30`) / 1000);
    y.fetchSparkMany.mockResolvedValue({
      series: {
        "S0.NS": {
          symbol: "S0.NS",
          gmtoffset: 19_800,
          t: [first - 86_400, first],
          c: [99, 100],
          regularMarketPrice: 100,
          regularMarketVolume: 1_000_000,
        },
      },
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    const result = await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(result).toMatchObject({ status: "partial", universe: "nifty500", scanned: 1 });
    expect(y.fetchSparkMany).toHaveBeenCalledTimes(1);
    expect(state.reports[0]).toMatchObject({
      status: "partial",
      ranking: { universe: "nifty500", universeSize: 450, scanned: 1 },
    });
  });

  it("keeps same-day reports separate by universe", async () => {
    state.watchlist = bigNifty500();
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );
    const first = Math.floor(Date.parse(`${DATE}T10:00:00+05:30`) / 1000);
    y.fetchSparkMany.mockResolvedValue({
      series: {
        "AAA.NS": {
          symbol: "AAA.NS",
          gmtoffset: 19_800,
          t: [first - 86_400, first],
          c: [99, 100],
          regularMarketPrice: 100,
          regularMarketVolume: 1_000_000,
        },
      },
      missing: [],
      failed: [],
      timedOut: false,
    });

    await runReport("morning", { now: MORNING_NOW });
    await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(state.reports.map((row) => row.universe)).toEqual(["nifty50", "nifty500"]);
  });

  it("skips a disabled Nifty 500 report without writing", async () => {
    state.appSettings = { nifty500_enabled: false };

    await expect(
      runReport("morning", { now: MORNING_NOW, universe: "nifty500" }),
    ).resolves.toEqual({ skipped: "Nifty 500 turned off" });
    expect(state.reports).toEqual([]);
    expect(y.fetchMany).not.toHaveBeenCalled();
    expect(y.fetchSparkMany).not.toHaveBeenCalled();
  });

  it("marks the chart fallback partial even when only illiquid stock data remains", async () => {
    state.watchlist = bigNifty500();
    y.fetchSparkMany.mockResolvedValue({ series: {}, missing: [], failed: ["ALL"], timedOut: false });
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => (symbol.startsWith("^") ? failed() : chartResult(symbol, 100, DATE))),
    );

    const result = await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(result).toMatchObject({ status: "partial", universe: "nifty500" });
    expect(state.reports[0]).toMatchObject({ status: "partial", universe: "nifty500" });
    expect(state.reports[0]?.note).toContain("batch scan fallback used");
  });

  it("fails a Nifty 500 run with an empty list and never saves Complete", async () => {
    state.watchlist = [];
    h.emptyWatchlist = true;

    const result = await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(result).toMatchObject({ status: "failed", scanned: 0, symbols: 0, universe: "nifty500" });
    expect(state.reports[0]).toMatchObject({ status: "failed", universe: "nifty500" });
    expect(String(state.reports[0]?.note)).toContain("list is empty. Run the seed.");
    expect(y.fetchMany).not.toHaveBeenCalled();
    expect(y.fetchSparkMany).not.toHaveBeenCalled();
  });

  it("fails a Nifty 500 run when the list has fewer than 400 symbols", async () => {
    state.watchlist = Array.from({ length: 50 }, (_, i) => `S${i}.NS`);

    const result = await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(result).toMatchObject({ status: "failed", symbols: 50, scanned: 0 });
    expect(String(state.reports[0]?.note)).toContain(
      "The Nifty 500 list has 50 symbols (expected about 500). Run the seed.",
    );
    expect(y.fetchSparkMany).not.toHaveBeenCalled();
  });

  it("never saves an empty Nifty 500 report as Complete", async () => {
    state.watchlist = bigNifty500();
    // The batch pass returns series that cannot be scored, and every full
    // chart fails too. The run must fail, not say Complete with no stocks.
    y.fetchSparkMany.mockResolvedValue({
      series: {
        "S0.NS": { symbol: "S0.NS", gmtoffset: 19_800, t: [], c: [], regularMarketPrice: 0, regularMarketVolume: 0 },
      },
      missing: [],
      failed: [],
      timedOut: false,
    });
    y.fetchMany.mockImplementation(async (symbols: string[]) => symbols.map(() => failed()));

    const result = await runReport("morning", { now: MORNING_NOW, universe: "nifty500" });

    expect(result).toMatchObject({ status: "failed", universe: "nifty500", scanned: 0 });
    expect(state.reports[0]).toMatchObject({ status: "failed", ai_text: null });
    expect(g.generateText).not.toHaveBeenCalled();
  });

  it("writes the first three symbols as top_symbols", async () => {
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    await runReport("morning", { now: MORNING_NOW });

    const row = state.reports.find((item) => item.kind === "morning");
    expect(row?.top_symbols).toEqual(["AAA.NS", "BBB.NS"]);
  });

  it("marks a run partial when 12 of 50 symbols are missing", async () => {
    const watchlist = Array.from({ length: 50 }, (_, i) => `S${i}.NS`);
    state.watchlist = watchlist;
    const missing = new Set(watchlist.slice(0, 12));
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) =>
        missing.has(symbol) ? failed() : chartResult(symbol, 100 + (symbol.length % 7), DATE),
      ),
    );

    const result = await runReport("morning", { now: MORNING_NOW });

    expect(result).toMatchObject({ status: "partial", scanned: 50, unavailable: 12 });
    const row = state.reports.find((item) => item.kind === "morning");
    expect(row).toMatchObject({ status: "partial", run_date: DATE });
    expect(String(row?.note)).toContain("12 of 50");
    expect(g.generateText).toHaveBeenCalledTimes(1);
  });

  it("marks the run failed and skips Gemini when nothing comes back", async () => {
    y.fetchMany.mockImplementation(async (symbols: string[]) => symbols.map(() => failed()));

    const result = await runReport("morning", { now: MORNING_NOW });

    expect(result).toMatchObject({ status: "failed", scanned: 2, unavailable: 2 });
    const row = state.reports.find((item) => item.kind === "morning");
    expect(row).toMatchObject({ status: "failed", ai_text: null });
    expect(g.generateText).not.toHaveBeenCalled();
  });

  it("builds the evening review and runs cleanup", async () => {
    vi.stubEnv("RETENTION_DAYS", "30");
    state.reports.push({
      run_date: DATE,
      kind: "morning",
      status: "ok",
      ranking: seedRanking(),
    });
    const closes: Record<string, number> = { "AAA.NS": 110, "BBB.NS": 90 };
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, closes[symbol] ?? 100, DATE)),
    );

    const result = await runReport("evening", { now: EVENING_NOW });

    expect(result).toMatchObject({ kind: "evening", status: "ok", runDate: DATE });
    const row = state.reports.find((item) => item.kind === "evening");
    const review = row?.review as { rows: Array<{ symbol: string; changePct: number }> };
    expect(review.rows).toHaveLength(1);
    expect(review.rows[0]).toMatchObject({ symbol: "AAA.NS", changePct: 10 });
    expect(state.rpcCalls).toEqual([{ name: "cleanup_old_data", args: { keep_days: 30 } }]);
  });

  it("skips Gemini when the owner has turned AI off", async () => {
    state.appSettings = {
      ai_enabled: false,
      retention_days: 14,
      top_n: 5,
      next_n: 15,
      min_score_highlight: 60,
      explain_limit_per_day: 5,
    };
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    const result = await runReport("morning", { now: MORNING_NOW });

    expect(result).toMatchObject({ status: "ok", aiOk: false });
    expect(g.generateText).not.toHaveBeenCalled();
    const row = state.reports.find((item) => item.kind === "morning");
    expect(row).toMatchObject({ ai_text: null, ai_error: "AI turned off by the owner" });
  });

  it("does not clean up on the morning run", async () => {
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    await runReport("morning", { now: MORNING_NOW });

    expect(state.rpcCalls).toEqual([]);
  });

  it("falls back to the built-in Nifty 50 when the watchlist fails", async () => {
    state.watchlist = [];
    state.failWatchlist = true;
    y.fetchMany.mockImplementation(async (symbols: string[]) =>
      symbols.map((symbol) => chartResult(symbol, 100, DATE)),
    );

    await runReport("morning", { now: MORNING_NOW });

    expect(y.fetchMany).toHaveBeenCalledTimes(1);
    const requested = y.fetchMany.mock.calls[0]![0] as string[];
    expect(requested).toHaveLength(5 + 50);
    expect(requested[5]).toBe("ADANIENT.NS");
  });
});
