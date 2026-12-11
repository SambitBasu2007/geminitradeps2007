import type { RankedStock, Review, ReviewRow, StockStats } from "../shared/types.js";
import { NEXT_N, TOP_N } from "./config.js";
import { round2 } from "./indicators.js";

const REVIEW_NOTE = "One day of results proves nothing; this only tracks what happened.";

/**
 * Compare the morning's top 20 with the evening's closes. Rows whose evening
 * stats are not from `todayDate` are ignored as stale. Aggregates cover the
 * morning top 5 only.
 */
export function reviewPicks(
  morningAll: RankedStock[],
  eveningStats: Record<string, StockStats | null>,
  todayDate: string,
  niftyChangePct: number | null,
): Review {
  const rows: ReviewRow[] = [];

  for (const pick of morningAll.slice(0, TOP_N + NEXT_N)) {
    const now = eveningStats[pick.symbol];
    if (!now || now.asOf !== todayDate) continue;
    const closeThen = pick.stats.close;
    if (!(closeThen > 0) || !Number.isFinite(now.close)) continue;

    rows.push({
      symbol: pick.symbol,
      morningRank: pick.rank,
      morningScore: pick.score,
      closeThen,
      closeNow: now.close,
      changePct: round2((now.close / closeThen - 1) * 100),
    });
  }

  const top = rows.filter((row) => row.morningRank <= TOP_N);
  const total = top.reduce((sum, row) => sum + row.changePct, 0);

  return {
    rows,
    topCount: top.length,
    topUp: top.filter((row) => row.changePct > 0).length,
    topAvgChangePct: top.length > 0 ? round2(total / top.length) : null,
    niftyChangePct,
    note: REVIEW_NOTE,
  };
}
