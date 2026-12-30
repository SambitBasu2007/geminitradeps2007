import type { IndexQuote, MarketInsights, Review } from "../shared/types.js";
import { round2 } from "./indicators.js";

/**
 * Next-session figures. The odds below were measured on 1,007 NSE sessions
 * from November 2022 to December 2026 with today's Nifty 50 members. They
 * describe the past and will drift, so re-measure before relying on them.
 *
 * Breadth, Nifty's own move and VIX together called the next day's direction
 * right 58% (up) and 49% (down) of the time while Nifty rose on 53% of all
 * days. That is too weak to show as a call, so mood describes the day only.
 */
export const TESTED = {
  /** Closes inside the one-day India VIX range. */
  rangeHeldPct: 78,
  /** Nifty opened higher after the S&P 500 rose by US_MOVE_PCT or more. */
  openHigherPct: 82,
  openHigherAnyDayPct: 61,
  /** Nifty opened lower after the S&P 500 fell by US_MOVE_PCT or more. */
  openLowerPct: 66,
  openLowerAnyDayPct: 39,
} as const;

const US_MOVE_PCT = 0.3;
const SESSIONS_PER_YEAR = 252;

export type Mood = "Strong" | "Mixed" | "Weak";

/** How broad the session was. Not a forecast. */
export function marketMood(insights: MarketInsights): Mood {
  const rising = (insights.up / insights.total) * 100;
  const above = insights.above20 ?? 50;
  if (rising >= 60 && above >= 60) return "Strong";
  if (rising <= 40 && above <= 40) return "Weak";
  return "Mixed";
}

/** The S&P 500's hint for the Nifty open; null when the US barely moved. */
export function openingHint(market: IndexQuote[] | null): "higher" | "lower" | null {
  const move = market?.find((row) => row.symbol === "^GSPC")?.chgPct;
  if (move === undefined || Math.abs(move) < US_MOVE_PCT) return null;
  return move > 0 ? "higher" : "lower";
}

export interface PriceRange {
  low: number;
  high: number;
  movePct: number;
}

/** One-day range implied by India VIX, an annual figure in percent. */
export function niftyRange(market: IndexQuote[] | null): PriceRange | null {
  const nifty = market?.find((row) => row.symbol === "^NSEI")?.close;
  const vix = market?.find((row) => row.symbol === "^INDIAVIX")?.close;
  if (!nifty || !vix || nifty <= 0 || vix <= 0) return null;
  const movePct = vix / Math.sqrt(SESSIONS_PER_YEAR);
  const move = (nifty * movePct) / 100;
  return { low: round2(nifty - move), high: round2(nifty + move), movePct: round2(movePct) };
}

export interface Levels {
  support: number;
  pivot: number;
  resistance: number;
}

/** Classic floor pivots from the last session's high, low and close. */
export function pivotLevels(high?: number, low?: number, close?: number): Levels | null {
  if (high === undefined || low === undefined || close === undefined) return null;
  const pivot = (high + low + close) / 3;
  return {
    support: round2(2 * pivot - high),
    pivot: round2(pivot),
    resistance: round2(2 * pivot - low),
  };
}

export interface EveningFigures {
  run_date: string;
  market: IndexQuote[] | null;
  review: Review | null;
}

export interface TrackRecord {
  /** Evenings with a review, and how often the top 5 beat Nifty. */
  reviews: number;
  beatNifty: number;
  avgEdgePct: number | null;
  /** Closes checked against the range given the evening before. */
  ranges: number;
  insideRange: number;
}

/** How this app's own past reports turned out. */
export function trackRecord(evenings: EveningFigures[]): TrackRecord {
  const rows = evenings.slice().sort((a, b) => (a.run_date < b.run_date ? -1 : 1));
  const edges = rows.flatMap(({ review }) =>
    review && review.topAvgChangePct !== null && review.niftyChangePct !== null
      ? [review.topAvgChangePct - review.niftyChangePct]
      : [],
  );

  let ranges = 0;
  let insideRange = 0;
  const nifty = (row: EveningFigures | undefined): IndexQuote | undefined =>
    row?.market?.find((quote) => quote.symbol === "^NSEI");
  for (let i = 0; i + 1 < rows.length; i++) {
    const range = niftyRange(rows[i]!.market);
    const today = nifty(rows[i]);
    const after = nifty(rows[i + 1]);
    if (!range || !today || !after || after.asOf <= today.asOf) continue;
    // A missed evening would compare a one-day range with a longer move.
    const previousClose = after.close / (1 + after.chgPct / 100);
    if (Math.abs(previousClose / today.close - 1) > 0.0005) continue;
    ranges++;
    if (after.close >= range.low && after.close <= range.high) insideRange++;
  }

  return {
    reviews: edges.length,
    beatNifty: edges.filter((edge) => edge > 0).length,
    avgEdgePct:
      edges.length > 0 ? round2(edges.reduce((sum, edge) => sum + edge, 0) / edges.length) : null,
    ranges,
    insideRange,
  };
}
