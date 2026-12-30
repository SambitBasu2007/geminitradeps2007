import type { Universe } from "../shared/types.js";

type UniverseSpec = {
  label: string;
  maxSymbols: number;
  twoStage: boolean;
};

/** The two stock universes and their scan shapes. */
export const UNIVERSES: Record<Universe, UniverseSpec> = {
  nifty50: { label: "Nifty 50", maxSymbols: 60, twoStage: false },
  nifty500: { label: "Nifty 500", maxSymbols: 600, twoStage: true },
};

export const DEFAULT_UNIVERSE: Universe = "nifty50";

/**
 * Times the crons in vercel.json fire, in IST. Vercel runs on UTC, so these
 * are 02:00 and 11:00 UTC. Change vercel.json and this object together: the
 * Vercel dashboard is overwritten by vercel.json on the next deploy.
 */
export const SCAN_TIMES = {
  morning: "07:30",
  morning500: "08:00",
  evening: "16:30",
  evening500: "17:00",
} as const;

/** Default number of Nifty 500 candidates checked in full (40-150). */
export const STAGE2_DEFAULT = 100;

export function isUniverse(value: unknown): value is Universe {
  return value === "nifty50" || value === "nifty500";
}

/** Keep the Stage 2 candidate count inside the SQL constraint range. */
export function clampCandidates(value: number): number {
  if (!Number.isFinite(value)) return STAGE2_DEFAULT;
  return Math.min(150, Math.max(40, Math.floor(value)));
}

/** Number of ranked stocks that make up "today's picks". */
export const TOP_N = 5;

/** Number of ranked stocks that follow the picks (ranks 6-20). */
export const NEXT_N = 15;

/** Default Nifty 50 watchlist, symbol for symbol the SQL seed in supabase/schema.sql. */
export const NIFTY50: readonly string[] = [
  "ADANIENT.NS",
  "ADANIPORTS.NS",
  "APOLLOHOSP.NS",
  "ASIANPAINT.NS",
  "AXISBANK.NS",
  "BAJAJ-AUTO.NS",
  "BAJAJFINSV.NS",
  "BAJFINANCE.NS",
  "BEL.NS",
  "BHARTIARTL.NS",
  "BSE.NS",
  "CIPLA.NS",
  "COALINDIA.NS",
  "DRREDDY.NS",
  "EICHERMOT.NS",
  "ETERNAL.NS",
  "GRASIM.NS",
  "HCLTECH.NS",
  "HDFCBANK.NS",
  "HDFCLIFE.NS",
  "HINDALCO.NS",
  "HINDUNILVR.NS",
  "ICICIBANK.NS",
  "INDIGO.NS",
  "INFY.NS",
  "ITC.NS",
  "JIOFIN.NS",
  "JSWSTEEL.NS",
  "KOTAKBANK.NS",
  "LT.NS",
  "M&M.NS",
  "MARUTI.NS",
  "MAXHEALTH.NS",
  "NESTLEIND.NS",
  "NTPC.NS",
  "ONGC.NS",
  "POWERGRID.NS",
  "RELIANCE.NS",
  "SBILIFE.NS",
  "SBIN.NS",
  "SHRIRAMFIN.NS",
  "SUNPHARMA.NS",
  "TATACONSUM.NS",
  "TATASTEEL.NS",
  "TCS.NS",
  "TECHM.NS",
  "TITAN.NS",
  "TMPV.NS",
  "TRENT.NS",
  "ULTRACEMCO.NS",
];

interface IndexSpec {
  name: string;
  symbol: string;
}

/** Session clock in minutes since local midnight. */
export interface MarketSpec {
  name: "IN" | "US";
  openMin: number;
  closeMin: number;
  tick: number;
  noEntriesBeforeMin: number;
  noEntriesAfterMin: number;
  flatByMin: number;
}

export const IN: MarketSpec = {
  name: "IN",
  openMin: 555,
  closeMin: 930,
  tick: 0.05,
  noEntriesBeforeMin: 585,
  noEntriesAfterMin: 900,
  flatByMin: 915,
};

export const US_TEST: MarketSpec = {
  name: "US",
  openMin: 570,
  closeMin: 960,
  tick: 0.01,
  noEntriesBeforeMin: 585,
  noEntriesAfterMin: 930,
  flatByMin: 955,
};

/** Sizing rules, version 1. */
export const CASH_BUFFER_PCT = 10;
export const MAX_POSITION_PCT = 75;
export const MIN_REWARD_RISK = 1.0;

/** An entry is gone once the price is this many times the risk above it. */
export const MAX_ENTRY_DRIFT_R = 0.5;

/** Setup shape. */
export const OR_MINUTES = 15;
export const BAR_MINUTES = 5;

/** Index quotes shown above the ranking. */
export const INDICES: readonly IndexSpec[] = [
  { name: "NIFTY 50", symbol: "^NSEI" },
  { name: "BANK NIFTY", symbol: "^NSEBANK" },
  { name: "INDIA VIX", symbol: "^INDIAVIX" },
  { name: "S&P 500", symbol: "^GSPC" },
  { name: "NASDAQ", symbol: "^IXIC" },
];
