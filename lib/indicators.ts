import type { Bar, StockStats } from "../shared/types.js";
import { IST_OFFSET_SEC, localParts } from "./time.js";

/** Round half away from zero. Python's round() is half-even; see the Part 3 notes. */
function roundTo(x: number, digits: number): number {
  const factor = 10 ** digits;
  return (Math.round(Math.abs(x) * factor) * Math.sign(x)) / factor;
}

function round1(x: number): number {
  return roundTo(x, 1);
}

export function round2(x: number): number {
  return roundTo(x, 2);
}

/** Mean of the last `n` values, or undefined when there are fewer than `n`. */
export function sma(xs: number[], n: number): number | undefined {
  if (n <= 0 || xs.length < n) return undefined;
  let sum = 0;
  for (let i = xs.length - n; i < xs.length; i++) sum += xs[i] ?? 0;
  return sum / n;
}

/**
 * Wilder-smoothed 14-period RSI. Needs at least 15 closes.
 * All gains gives 100, a flat series gives 50.
 */
export function rsi14(closes: number[]): number | undefined {
  if (closes.length < 15) return undefined;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= 14; i++) {
    const delta = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    if (delta > 0) avgGain += delta;
    else avgLoss -= delta;
  }
  avgGain /= 14;
  avgLoss /= 14;

  for (let i = 15; i < closes.length; i++) {
    const delta = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    avgGain = (avgGain * 13 + Math.max(delta, 0)) / 14;
    avgLoss = (avgLoss * 13 + Math.max(-delta, 0)) / 14;
  }

  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

/**
 * Summary stats for one symbol from its daily bars (oldest first).
 *
 * `offsetSec` is the market's local offset used for `asOf`; it defaults to IST
 * and callers pass the chart's meta.gmtoffset for other markets.
 */
/**
 * Summary stats from closing prices only (the Nifty 500 first pass). The maths
 * match computeStock for change, 5-day change, RSI and the SMAs. Volume is
 * absent, `fromHigh20` uses the highest close, and `closeOnly` is set.
 */
export function computeStockFromCloses(
  t: number[],
  c: (number | null)[],
  gmtoffset: number = IST_OFFSET_SEC,
): StockStats | null {
  const bars: Bar[] = [];
  const count = Math.min(t.length, c.length);
  for (let i = 0; i < count; i++) {
    const close = c[i];
    if (typeof close !== "number" || !Number.isFinite(close)) continue;
    const stamp = t[i];
    bars.push({
      t: typeof stamp === "number" && Number.isFinite(stamp) ? stamp : 0,
      o: close,
      h: close,
      l: close,
      c: close,
      v: 0,
    });
  }

  const stats = computeStock(bars, gmtoffset);
  if (!stats) return null;
  delete stats.volX;
  stats.closeOnly = true;
  return stats;
}

export function computeStock(bars: Bar[], offsetSec: number = IST_OFFSET_SEC): StockStats | null {
  const pts: Bar[] = [];
  for (const bar of bars) {
    if (!Number.isFinite(bar.c)) continue;
    pts.push({
      t: bar.t,
      o: Number.isFinite(bar.o) ? bar.o : bar.c,
      h: Number.isFinite(bar.h) ? bar.h : bar.c,
      l: Number.isFinite(bar.l) ? bar.l : bar.c,
      c: bar.c,
      v: Number.isFinite(bar.v) ? bar.v : 0,
    });
  }

  if (pts.length < 2) return null;
  const last = pts[pts.length - 1]!;
  const prev = pts[pts.length - 2]!;
  if (!(prev.c > 0)) return null;

  const closes = pts.map((p) => p.c);
  const stats: StockStats = {
    close: round2(last.c),
    chgPct: round2((last.c / prev.c - 1) * 100),
    asOf: localParts(last.t, offsetSec).date,
  };

  if (pts.length >= 6) {
    const base = pts[pts.length - 6]!;
    if (base.c > 0) {
      stats.chg5Pct = round2((last.c / base.c - 1) * 100);
      const volumes: number[] = [];
      for (let i = pts.length - 6; i < pts.length - 1; i++) {
        const v = pts[i]!.v;
        if (v > 0) volumes.push(v);
      }
      if (volumes.length > 0 && last.v >= 0) {
        const mean = volumes.reduce((a, b) => a + b, 0) / volumes.length;
        if (mean > 0) stats.volX = round1(last.v / mean);
      }
    }
  }

  if (closes.length >= 15) {
    const rsi = rsi14(closes);
    if (rsi !== undefined) stats.rsi = round1(rsi);
  }

  const s20 = sma(closes, 20);
  if (s20 !== undefined) stats.sma20 = round2(s20);
  const s50 = sma(closes, 50);
  if (s50 !== undefined) stats.sma50 = round2(s50);
  const s200 = sma(closes, 200);
  if (s200 !== undefined) stats.sma200 = round2(s200);

  if (pts.length >= 20) {
    let high = 0;
    for (let i = pts.length - 20; i < pts.length; i++) {
      const h = pts[i]!.h;
      if (h > high) high = h;
    }
    if (high > 0) {
      stats.fromHigh20 = round2(Math.max(0, ((high - last.c) / high) * 100));
    }
  }

  return stats;
}
