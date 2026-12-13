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
}

export interface ScanResult {
  ranking: Ranking;
  stage1: Record<string, StockStats | null>;
  timedOut: boolean;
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
      statsBySymbol[symbols[i]!] = computeStock(chart.data.bars, chart.data.gmtoffset);
    }
    const ranking = buildRanking(statsBySymbol);
    return { ranking: { ...ranking, universe: o.universe, universeSize: symbols.length }, stage1: statsBySymbol, timedOut };
  }

  const stage1Budget = Math.floor(budgetMs * STAGE1_SHARE);
  const spark = await fetchSparkMany(
    symbols,
    { range: "1y", interval: "1d" },
    { concurrency: 3, staggerMs: 200, budgetMs: stage1Budget },
  );

  const stage1: Record<string, StockStats | null> = {};
  for (const symbol of symbols) {
    const series = spark.series[symbol];
    stage1[symbol] = series
      ? computeStockFromCloses(series.t, series.c, series.gmtoffset)
      : null;
  }

  const minTradedValue = o.minTradedValue ?? 50_000_000;
  const eligible = new Set<string>();
  let illiquid = 0;
  for (const symbol of symbols) {
    const stats = stage1[symbol];
    const series = spark.series[symbol];
    if (!stats || !series) continue;
    const price = series.regularMarketPrice;
    const volume = series.regularMarketVolume;
    if (
      typeof price === "number" &&
      typeof volume === "number" &&
      Number.isFinite(price) &&
      Number.isFinite(volume)
    ) {
      if (price * volume >= minTradedValue) eligible.add(symbol);
      else illiquid++;
    } else {
      eligible.add(symbol);
    }
  }

  const candidateCount = clampCandidates(o.candidates ?? STAGE2_DEFAULT);
  const candidates = selectCandidates(stage1, eligible, candidateCount);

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
    stage2[symbol] = computeStock(chart.data.bars, chart.data.gmtoffset);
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

  return { ranking, stage1, timedOut };
}
