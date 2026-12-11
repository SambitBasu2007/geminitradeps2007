import type { RankedStock, Ranking, StockStats } from "../shared/types.js";
import { NEXT_N, TOP_N } from "./config.js";
import { scoreStock } from "./score.js";

/**
 * Sort by score, then by today's move, then by symbol; rank from 1.
 * A day whose best score is under 50 is flagged as weak.
 */
export function buildRanking(statsBySymbol: Record<string, StockStats | null>): Ranking {
  const rated: Omit<RankedStock, "rank">[] = [];
  const unavailable: string[] = [];

  for (const [symbol, stats] of Object.entries(statsBySymbol)) {
    if (!stats) {
      unavailable.push(symbol);
      continue;
    }
    const { score, why } = scoreStock(stats);
    rated.push({ symbol, score, stats, why });
  }

  rated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.stats.chgPct !== a.stats.chgPct) return b.stats.chgPct - a.stats.chgPct;
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
  });

  const all: RankedStock[] = rated.map((row, i) => ({ ...row, rank: i + 1 }));
  const bestScore = all[0]?.score ?? null;

  return {
    all,
    unavailable: unavailable.sort(),
    scanned: all.length + unavailable.length,
    weakDay: bestScore !== null && bestScore < 50,
    bestScore,
  };
}

export function topOf(ranking: Ranking): RankedStock[] {
  return ranking.all.slice(0, TOP_N);
}

export function nextOf(ranking: Ranking): RankedStock[] {
  return ranking.all.slice(TOP_N, TOP_N + NEXT_N);
}
