import type { Ranking, StockStats, Universe } from "../shared/types.js";
import { clampCandidates, STAGE2_DEFAULT } from "./config.js";
import { computeStock, computeStockFromCloses } from "./indicators.js";
import { buildRanking } from "./rank.js";
import { scoreStock } from "./score.js";
import { fetchMany, fetchSparkMany } from "./yahoo.js";

const FETCH_CONCURRENCY = 6;
const STAGE1_SHARE = 0.4;

export interface ScanOptions {
  universe: Universe;
  symbols: string[];
  budgetMs: number;
  candidates?: number;
  minTradedValue?: number;
  /** Set for a live rescan so a part-day volume is not scored. */
  nowMs?: number;
}

export interface ScanResult {
  ranking: Ranking;
  stage1: Record<string, StockStats | null>;
  timedOut: boolean;
  fallbackUsed: boolean;
}

/**
 * Full daily charts for every symbol, with the liquidity filter. Used for the
 * whole universe when the batch pass fails, and when it leaves no candidate.
 * A symbol whose traded value is unknown stays in the running; an empty result
 * is never returned while real stock data came back.
 */
async function fullChartScan(o: {
  symbols: string[];
  budgetMs: number;
  minTradedValue: number;
  candidateCount: number;
  nowMs?: number;
}): Promise<ScanResult> {
  const charts = await fetchMany(
    o.symbols,
    { range: "1y", interval: "1d" },
    FETCH_CONCURRENCY,
    o.budgetMs,
  );

  const stage1: Record<string, StockStats | null> = {};
  const eligibleStats: Record<string, StockStats | null> = {};
  let illiquid = 0;
  let timedOut = false;

  for (let i = 0; i < o.symbols.length; i++) {
    const symbol = o.symbols[i]!;
    const chart = charts[i];
    if (!chart?.ok) {
      stage1[symbol] = null;
      if (chart?.error === "time budget") timedOut = true;
      continue;
    }

    const stats = computeStock(chart.data.bars, chart.data.gmtoffset, o.nowMs);
    stage1[symbol] = stats;
    if (!stats) continue;

    const last = chart.data.bars[chart.data.bars.length - 1];
    const tradedValue = last ? last.c * last.v : Number.NaN;
    if (Number.isFinite(tradedValue) && tradedValue > 0 && tradedValue < o.minTradedValue) {
      illiquid++;
      continue;
    }
    eligibleStats[symbol] = stats;
  }

  let candidates = selectCandidates(
    eligibleStats,
    new Set(Object.keys(eligibleStats)),
    o.candidateCount,
  );
  if (candidates.length === 0) {
    // Every stock was filtered out: rank what came back rather than save an
    // empty "Complete" report.
    candidates = selectCandidates(stage1, new Set(Object.keys(stage1)), o.candidateCount);
  }

  const candidateStats: Record<string, StockStats | null> = {};
  for (const symbol of candidates) candidateStats[symbol] = stage1[symbol] ?? null;
  const base = buildRanking(candidateStats);

  return {
    ranking: {
      ...base,
      unavailable: o.symbols.filter((symbol) => !stage1[symbol]),
      scanned: o.symbols.filter((symbol) => stage1[symbol]).length,
      universe: "nifty500",
      universeSize: o.symbols.length,
      candidates: candidates.length,
      illiquid,
      fallbackUsed: true,
    },
    stage1,
    timedOut,
    fallbackUsed: true,
  };
}

function selectCandidates(
  stage1: Record<string, StockStats | null>,
  eligible: Set<string>,
  count: number,
): string[] {
  const rated: Array<{ symbol: string; score: number; chg: number }> = [];
  for (const [symbol, stats] of Object.entries(stage1)) {
    if (!stats || !eligible.has(symbol)) continue;
    rated.push({ symbol, score: scoreStock(stats).score, chg: stats.chgPct });
  }

  rated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.chg !== a.chg) return b.chg - a.chg;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });

  return rated.slice(0, count).map((row) => row.symbol);
}

/**
 * Scan one universe. Nifty 50 uses the single-pass chart scan; Nifty 500 uses
 * a cheap spark pass, a liquidity filter, then full charts for the strongest
 * candidates only. Never throws for a Yahoo failure: bad symbols become
 * unavailable and the ranking holds what came back.
 */
export async function scanUniverse(o: ScanOptions): Promise<ScanResult> {
  const { symbols, budgetMs } = o;
  const started = Date.now();

  if (o.universe !== "nifty500") {
    const charts = await fetchMany(
      symbols,
      { range: "1y", interval: "1d" },
      FETCH_CONCURRENCY,
      budgetMs,
    );
    const statsBySymbol: Record<string, StockStats | null> = {};
    let timedOut = false;
    for (let i = 0; i < symbols.length; i++) {
      const chart = charts[i];
      if (!chart?.ok) {
        statsBySymbol[symbols[i]!] = null;
        if (chart?.error === "time budget") timedOut = true;
        continue;
      }
      statsBySymbol[symbols[i]!] = computeStock(chart.data.bars, chart.data.gmtoffset, o.nowMs);
    }
    const ranking = buildRanking(statsBySymbol);
    return {
      ranking: { ...ranking, universe: o.universe, universeSize: symbols.length },
      stage1: statsBySymbol,
      timedOut,
      fallbackUsed: false,
    };
  }

  const stage1Budget = Math.floor(budgetMs * STAGE1_SHARE);
  const spark = await fetchSparkMany(
    symbols,
    { range: "1y", interval: "1d" },
    { concurrency: 3, staggerMs: 200, budgetMs: stage1Budget },
  );

  const minTradedValue = o.minTradedValue ?? 50_000_000;
  const candidateCount = clampCandidates(o.candidates ?? STAGE2_DEFAULT);
  if (
    symbols.length > 0 &&
    Object.keys(spark.series).length === 0 &&
    (spark.failed.length > 0 || spark.timedOut)
  ) {
    const remaining = Math.max(5_000, budgetMs - (Date.now() - started));
    return fullChartScan({
      symbols,
      budgetMs: remaining,
      minTradedValue,
      candidateCount,
      nowMs: o.nowMs,
    });
  }

  const stage1: Record<string, StockStats | null> = {};
  for (const symbol of symbols) {
    const series = spark.series[symbol];
    stage1[symbol] = series
      ? computeStockFromCloses(series.t, series.c, series.gmtoffset)
      : null;
  }

  const eligible = new Set<string>();
  let illiquid = 0;
  for (const symbol of symbols) {
    const stats = stage1[symbol];
    const series = spark.series[symbol];
    if (!stats || !series) continue;
    const price = series.regularMarketPrice;
    const volume = series.regularMarketVolume;
    const known =
      typeof price === "number" &&
      typeof volume === "number" &&
      Number.isFinite(price) &&
      Number.isFinite(volume) &&
      price >= 0 &&
      volume >= 0;

    // The batch endpoint often leaves the volume out. Keep those symbols: the
    // full chart in Stage 2 carries the real volume. A filter on missing data
    // would drop the whole universe and leave an empty report.
    if (known && price * volume < minTradedValue) {
      illiquid++;
      continue;
    }
    eligible.add(symbol);
  }

  let candidates = selectCandidates(stage1, eligible, candidateCount);
  if (candidates.length === 0) {
    const remaining = Math.max(5_000, budgetMs - (Date.now() - started));
    return fullChartScan({
      symbols,
      budgetMs: remaining,
      minTradedValue,
      candidateCount,
      nowMs: o.nowMs,
    });
  }

  const remaining = Math.max(5_000, budgetMs - (Date.now() - started));
  const charts = await fetchMany(
    candidates,
    { range: "1y", interval: "1d" },
    FETCH_CONCURRENCY,
    remaining,
  );

  const stage2: Record<string, StockStats | null> = {};
  let stage2TimedOut = false;
  for (let i = 0; i < candidates.length; i++) {
    const symbol = candidates[i]!;
    const chart = charts[i];
    if (!chart?.ok) {
      if (chart?.error === "time budget") stage2TimedOut = true;
      stage2[symbol] = stage1[symbol] ?? null;
      continue;
    }
    stage2[symbol] = computeStock(chart.data.bars, chart.data.gmtoffset, o.nowMs);
  }

  const base = buildRanking(stage2);
  const unavailable = symbols.filter((symbol) => !stage1[symbol]);
  const scanned = symbols.filter((symbol) => stage1[symbol]).length;
  const timedOut = spark.timedOut || stage2TimedOut;

  const ranking: Ranking = {
    ...base,
    unavailable,
    scanned,
    universe: "nifty500",
    universeSize: symbols.length,
    candidates: candidates.length,
    illiquid,
  };

  return { ranking, stage1, timedOut, fallbackUsed: false };
}
