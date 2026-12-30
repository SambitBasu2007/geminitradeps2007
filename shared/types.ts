export interface Bar {
  t: number; // bar start, epoch seconds
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface Chart {
  symbol: string;
  gmtoffset: number;
  bars: Bar[];
}

export type Fetched<T> = { ok: true; data: T } | { ok: false; error: string };

/** Stock universe id, used by both server and browser. */
export type Universe = "nifty50" | "nifty500";

export interface StockStats {
  close: number;
  chgPct: number;
  chg5Pct?: number;
  volX?: number;
  rsi?: number;
  sma20?: number;
  sma50?: number;
  sma200?: number;
  fromHigh20?: number;
  asOf: string;
  /** True when only closing prices were used (the Nifty 500 first pass). */
  closeOnly?: boolean;
}

export interface RankedStock {
  rank: number;
  symbol: string;
  score: number;
  stats: StockStats;
  why: string[];
}

export interface Ranking {
  all: RankedStock[];
  unavailable: string[];
  scanned: number;
  weakDay: boolean;
  bestScore: number | null;
  /** Set for a two-stage Nifty 500 scan. */
  universe?: Universe;
  /** Symbols requested in the scan. */
  universeSize?: number;
  /** Symbols checked in full in Stage 2. */
  candidates?: number;
  /** Symbols excluded by the liquidity filter. */
  illiquid?: number;
  /** True when the spark endpoint failed and full charts were used for all symbols. */
  fallbackUsed?: boolean;
}

export interface IndexQuote {
  name: string;
  symbol: string;
  close: number;
  chgPct: number;
  asOf: string;
}

export interface ReviewRow {
  symbol: string;
  morningRank: number;
  morningScore: number;
  closeThen: number;
  closeNow: number;
  changePct: number;
}

export interface Review {
  rows: ReviewRow[];
  topCount: number;
  topUp: number;
  topAvgChangePct: number | null;
  niftyChangePct: number | null;
  note: string;
}

export type StopRule = "or-mid" | "or-low";

export interface OpeningRange {
  high: number;
  low: number;
  bars: number;
  complete: boolean;
}

export type TradeStatus = "closed" | "before_open" | "waiting" | "expired" | "triggered";

export interface TradePlan {
  stop: number;
  riskPerShare: number;
  target: number;
  targetR: number;
  stopRule: StopRule;
  flatBy: string;
}

export interface HistoryTrade {
  date: string;
  time: string;
  entry: number;
  stop: number;
  target: number;
  outcome: "target" | "stop" | "close";
  R: number;
}

export interface HistoryReplay {
  sessions: number;
  triggered: number;
  target: number;
  stop: number;
  close: number;
  green: number;
  avgR: number | null;
  trades: HistoryTrade[];
}

export interface MonteCarlo {
  replays: number;
  seed: number;
  pTarget: number;
  pStop: number;
  pNeither: number;
  pGreen: number;
  medianClose: number;
  p5Close: number;
  p95Close: number;
  avgR: number;
}

export interface ReplayResult {
  history: HistoryReplay;
  monteCarlo: MonteCarlo;
  verdict: string;
  note: string;
}

export interface SizingLimit {
  name: string;
  shares: number;
}

export interface Sizing {
  qty: number;
  boundBy: string;
  cost: number;
  maxLoss: number;
  limits: SizingLimit[];
  refusal: string | null;
}

export interface RiskVerdict {
  pass: boolean;
  blocks: string[];
  warnings: string[];
}

export interface TradeSettings {
  budget: number;
  maxLossPerTrade: number;
  maxDailyLoss: number;
  maxOrder: number;
  /** Optional personal rules; the version-1 constants are the defaults. */
  cashBufferPct?: number;
  maxPositionPct?: number;
  minRewardRisk?: number;
}

export interface TradeCheckResult {
  symbol: string;
  asOf: string;
  status: TradeStatus;
  reason: string;
  openingRange: OpeningRange | null;
  entry?: number;
  entryTime?: string;
  /** Epoch seconds of the entry (the close of the trigger bar). */
  entryTs?: number;
  plan?: TradePlan;
  replay?: ReplayResult;
  sizing?: Sizing;
  risk?: RiskVerdict;
  /** Latest price today at check time; `ts` is the start of its 5-minute bar. */
  last?: { price: number; ts: number };
  /** What happened between the entry and the check. "live" means neither level was touched. */
  outcome?: "live" | "stop" | "target";
}

export type PaperStatus = "open" | "target" | "stop" | "closed" | "void";

/** One row of public.paper_trades, as the browser and server see it. */
export interface PaperTrade {
  id: string;
  user_id: string;
  check_id: string | null;
  symbol: string;
  trade_date: string;
  entry_ts: string;
  entry: number;
  stop: number;
  target: number;
  qty: number;
  status: PaperStatus;
  exit_price: number | null;
  pnl: number | null;
  created_at: string;
  settled_at: string | null;
}

export interface ReportContent {
  market: IndexQuote[] | null;
  ranking: Ranking;
  review: Review | null;
  aiText: string | null;
}
