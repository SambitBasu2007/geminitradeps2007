import type {
  IndexQuote,
  RankedStock,
  Ranking,
  Review,
  TradeCheckResult,
  Universe,
} from "../shared/types.js";
import { UNIVERSES } from "./config.js";

type PromptKind = "morning" | "evening" | "explain";

const SHARED_RULES =
  "You are a cautious market analyst writing for a small private group of Indian retail traders. " +
  "Use ONLY the JSON data provided. Do not invent numbers, news, earnings, events or reasons for moves. " +
  "Do not predict prices and do not promise outcomes: never use the words sure shot, guaranteed or will go up. " +
  "Amounts are in rupees. Write plain text with short numbered sections and no tables. Maximum 220 words.";

const MORNING_TASK =
  "Write the MORNING outlook for the Indian market. The market is not open yet; figures are from the last " +
  "completed session. Sections: 1 Market tone, using the index moves, India VIX direction, the latest US close, and breadth and sectors when given. " +
  "2 Top 5 setups, one short line each using the score, reasons and numbers given. " +
  "3 Also worth a look: the next three contenders by name. " +
  "4 What to watch today, only things visible in the data, for example VIX rising or falling, stocks marked " +
  "extended today, strength on low volume. 5 Cautions: mention the data dates, and if weakDay is true say the " +
  "best score is low.";

const EVENING_TASK =
  "Write the EVENING summary. Sections: 1 How the day went, using the index moves, and breadth and sectors when given. " +
  "2 Review of this morning's top 5: how many rose, the average move against Nifty, the best and the worst, " +
  "and say plainly that one day proves nothing. 3 Tomorrow's top 5 by score. 4 Cautions about stale or missing data.";

const EXPLAIN_TASK =
  "Explain this single-stock opening-range check. Sections: 1 Summary. 2 Setup quality. " +
  "3 Replay odds: quote the replay verdict exactly as given, target first versus stop first, and the history " +
  "counts. 4 Position size and risk. 5 Exit plan. 6 Red flags and what to verify in the broker app. " +
  "7 Suggestion: TAKE, SKIP or WAIT with reasons. This is a reading of the numbers, not advice.";

const TASKS: Record<PromptKind, string> = {
  morning: MORNING_TASK,
  evening: EVENING_TASK,
  explain: EXPLAIN_TASK,
};

/** Shared rules, then the task, then DATA: and the compact JSON payload. */
export function buildPrompt(
  kind: PromptKind,
  payloadJson: string,
  universe?: Universe,
): string {
  const scope = universe
    ? `This report covers the ${UNIVERSES[universe].label} universe.\n\n`
    : "";
  const task =
    kind === "morning" && universe === "nifty500"
      ? `${TASKS[kind]} In Cautions, mention that only the strongest candidates were checked in full, unless the scan note says the full-chart fallback was used.`
      : TASKS[kind];
  return `${SHARED_RULES}\n\n${scope}${task}\n\nDATA:\n${payloadJson}`;
}

/** Two-stage scan fields added to a Nifty 500 payload. */
function scanFields(ranking: Ranking): Record<string, unknown> {
  if (ranking.universe !== "nifty500") return {};
  const candidates = ranking.candidates ?? 0;
  return {
    universe: "nifty500",
    universeSize: ranking.universeSize ?? ranking.scanned,
    candidatesChecked: candidates,
    illiquid: ranking.illiquid ?? 0,
    scanNote: ranking.fallbackUsed
      ? "The batch endpoint failed; full daily charts were used for the available symbols."
      : `The first pass used closing prices only; the strongest ${candidates} stocks were checked in full.`,
    fallbackUsed: ranking.fallbackUsed ?? false,
  };
}

export const MAX_PAYLOAD = 6_000;

/** Exchange suffixes are noise in a prompt; the model only needs the ticker. */
function bareSymbol(symbol: string): string {
  return symbol.replace(/\.(NS|BO)$/i, "");
}

function marketRows(market: IndexQuote[]): Array<Omit<IndexQuote, "symbol">> {
  return market.map((quote) => ({
    name: quote.name,
    close: quote.close,
    chgPct: quote.chgPct,
    asOf: quote.asOf,
  }));
}

interface Counts {
  topN?: number;
  nextN?: number;
}

function topRows(ranking: Ranking, topN = 5): Array<Record<string, unknown>> {
  return ranking.all.slice(0, topN).map((row) => ({
    symbol: bareSymbol(row.symbol),
    score: row.score,
    close: row.stats.close,
    chgPct: row.stats.chgPct,
    chg5Pct: row.stats.chg5Pct,
    rsi: row.stats.rsi,
    volX: row.stats.volX,
    why: row.why,
  }));
}

function nextRows(
  ranking: Ranking,
  topN = 5,
  nextN = 15,
): Array<{ symbol: string; score: number }> {
  return ranking.all
    .slice(topN, topN + nextN)
    .map((row: RankedStock) => ({ symbol: bareSymbol(row.symbol), score: row.score }));
}

/** Breadth and the sector extremes, when the report has them. */
function breadthFields(ranking: Ranking): Record<string, unknown> {
  const all = ranking.insights;
  if (!all) return {};
  const sector = (row: { name: string; avgChgPct: number }) => `${row.name} ${row.avgChgPct}%`;
  return {
    breadth: { stocks: all.total, up: all.up, down: all.down, pctAbove20d: all.above20 },
    strongestSectors: all.sectors.slice(0, 3).map(sector),
    weakestSectors: all.sectors.slice(-3).reverse().map(sector),
  };
}

function weakDayFields(ranking: Ranking): { weakDay: boolean; bestScore: number | null } {
  return { weakDay: ranking.weakDay, bestScore: ranking.bestScore };
}

/** Morning payload: indices, the top N with reasons, the next N by name and score. */
export function compactMorning(
  market: IndexQuote[],
  ranking: Ranking,
  counts: Counts = {},
): string {
  const topN = counts.topN ?? 5;
  return JSON.stringify({
    ...scanFields(ranking),
    market: marketRows(market),
    ...weakDayFields(ranking), ...breadthFields(ranking),
    top: topRows(ranking, topN),
    next: nextRows(ranking, topN, counts.nextN ?? 15),
  });
}

/** Evening payload: the morning shape plus the review, without the contenders. */
export function compactEvening(
  market: IndexQuote[],
  ranking: Ranking,
  review: Review | null,
  counts: Counts = {},
): string {
  return JSON.stringify({
    ...scanFields(ranking),
    market: marketRows(market),
    ...weakDayFields(ranking), ...breadthFields(ranking),
    top: topRows(ranking, counts.topN ?? 5),
    review,
  });
}

/** Explain payload: the trade check without raw bars; per-session trades dropped if long. */
export function compactExplain(check: TradeCheckResult): string {
  const full = JSON.stringify(check);
  if (full.length <= MAX_PAYLOAD) return full;

  const withoutTrades: TradeCheckResult = check.replay
    ? { ...check, replay: { ...check.replay, history: { ...check.replay.history, trades: [] } } }
    : check;
  const compact = JSON.stringify(withoutTrades);
  if (compact.length <= MAX_PAYLOAD) return compact;

  return JSON.stringify({
    symbol: check.symbol,
    asOf: check.asOf,
    status: check.status,
    reason: check.reason,
    openingRange: check.openingRange,
    entry: check.entry,
    entryTime: check.entryTime,
    plan: check.plan,
    replay: check.replay
      ? {
          history: {
            sessions: check.replay.history.sessions,
            triggered: check.replay.history.triggered,
            target: check.replay.history.target,
            stop: check.replay.history.stop,
            close: check.replay.history.close,
            green: check.replay.history.green,
            avgR: check.replay.history.avgR,
          },
          monteCarlo: check.replay.monteCarlo,
          verdict: check.replay.verdict,
          note: check.replay.note,
        }
      : undefined,
    sizing: check.sizing,
    risk: check.risk,
  });
}
