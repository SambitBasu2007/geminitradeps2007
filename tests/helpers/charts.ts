import type { Bar, Chart, Fetched, StockStats } from "../../shared/types.js";
import { computeStock } from "../../lib/indicators.js";

/** Two daily bars ending on `date` at 10:00 IST. */
export function makeChart(symbol: string, close: number, date: string): Chart {
  const end = Math.floor(Date.parse(`${date}T10:00:00+05:30`) / 1000);
  const bars: Bar[] = [
    { t: end - 86_400, o: close - 2, h: close, l: close - 2, c: close - 1, v: 1_000 },
    { t: end, o: close - 1, h: close + 1, l: close - 1, c: close, v: 1_500 },
  ];
  return { symbol, gmtoffset: 19_800, bars };
}

export function chartResult(symbol: string, close: number, date: string): Fetched<Chart> {
  return { ok: true, data: makeChart(symbol, close, date) };
}

export function failed(): Fetched<Chart> {
  return { ok: false, error: "HTTP 404" };
}

/** Stats for one symbol with an explicit date, for seeding a morning ranking. */
export function stats(symbol: string, close: number, date: string): StockStats {
  const computed = computeStock(makeChart(symbol, close, date).bars, 19_800);
  if (!computed) throw new Error(`no stats for ${symbol}`);
  return computed;
}
