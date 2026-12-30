import type { MarketInsights, Mover, SectorMove, StockStats } from "../shared/types.js";
import { round2 } from "./indicators.js";

const LIST_SIZE = 5;
const MIN_SECTOR_STOCKS = 2;

/**
 * Breadth, movers and sector strength for a whole scan. Only stocks from the
 * latest session count, so a stale quote cannot distort the day.
 */
export function buildInsights(
  statsBySymbol: Record<string, StockStats | null>,
  sectorOf: (symbol: string) => string | undefined = () => undefined,
): MarketInsights | null {
  const known = Object.entries(statsBySymbol).filter(
    (entry): entry is [string, StockStats] => entry[1] !== null,
  );
  if (known.length === 0) return null;
  const asOf = known.reduce((latest, [, stats]) => (stats.asOf > latest ? stats.asOf : latest), "");
  const rows = known.filter(([, stats]) => stats.asOf === asOf);

  const above = (key: "sma20" | "sma50" | "sma200"): number | null => {
    const usable = rows.filter(([, stats]) => stats[key] !== undefined);
    if (usable.length === 0) return null;
    const over = usable.filter(([, stats]) => stats.close > stats[key]!).length;
    return Math.round((over / usable.length) * 100);
  };

  const byChange: Mover[] = rows
    .map(([symbol, stats]) => ({ symbol, value: stats.chgPct }))
    .sort((a, b) => b.value - a.value);
  const oversold: Mover[] = rows
    .flatMap(([symbol, { rsi }]) => (rsi !== undefined && rsi < 30 ? [{ symbol, value: rsi }] : []))
    .sort((a, b) => a.value - b.value);

  const groups = new Map<string, number[]>();
  for (const [symbol, stats] of rows) {
    const sector = sectorOf(symbol);
    if (!sector) continue;
    groups.set(sector, [...(groups.get(sector) ?? []), stats.chgPct]);
  }
  const mean = (xs: number[]): number => round2(xs.reduce((a, b) => a + b, 0) / xs.length);
  const sectors: SectorMove[] = [...groups]
    .filter(([, moves]) => moves.length >= MIN_SECTOR_STOCKS)
    .map(([name, moves]) => ({
      name,
      count: moves.length,
      up: moves.filter((move) => move > 0).length,
      avgChgPct: mean(moves),
    }))
    .sort((a, b) => b.avgChgPct - a.avgChgPct);

  return {
    asOf,
    total: rows.length,
    up: rows.filter(([, stats]) => stats.chgPct > 0).length,
    down: rows.filter(([, stats]) => stats.chgPct < 0).length,
    avgChgPct: mean(rows.map(([, stats]) => stats.chgPct)),
    above20: above("sma20"),
    above50: above("sma50"),
    above200: above("sma200"),
    nearHigh: rows.filter(([, stats]) => (stats.fromHigh20 ?? 100) <= 1).length,
    overbought: rows.filter(([, stats]) => (stats.rsi ?? 0) > 70).length,
    oversold: oversold.length,
    gainers: byChange.filter((row) => row.value > 0).slice(0, LIST_SIZE),
    losers: byChange.filter((row) => row.value < 0).reverse().slice(0, LIST_SIZE),
    oversoldList: oversold.slice(0, LIST_SIZE),
    sectors,
  };
}
