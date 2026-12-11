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
