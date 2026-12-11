import type { Bar, PaperStatus, PaperTrade } from "../shared/types.js";
import { IN, type MarketSpec } from "./config.js";
import { IST_OFFSET_SEC, hhmm, localParts } from "./time.js";

/** NSE paper trades are capped per user per day. */
export const PAPER_TRADES_PER_DAY = 3;

export interface PaperPosition {
  tradeDate: string;
  /** Epoch seconds of the entry (the close of the trigger bar). */
  entryTs: number;
  entry: number;
  stop: number;
  target: number;
  qty: number;
}

export interface Settlement {
  status: PaperStatus;
  exitPrice: number | null;
  pnl: number | null;
  reason: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Walk the 5-minute bars after the entry and stop out first, then take the
 * target, otherwise close at the last bar before the flat-by time. A gap
 * through a level fills at the bar's open, which is the cautious reading.
 */
export function settlePaperTrade(
  position: PaperPosition,
  bars: Bar[],
  offsetSec: number = IST_OFFSET_SEC,
  spec: MarketSpec = IN,
): Settlement {
  const from = position.entryTs;
  const window = bars
    .filter((bar) => {
      if (bar.t < from) return false;
      const local = localParts(bar.t, offsetSec);
      return local.date === position.tradeDate && local.minutes <= spec.flatByMin;
    })
    .sort((a, b) => a.t - b.t);

  if (window.length === 0) {
    return {
      status: "void",
      exitPrice: null,
      pnl: null,
      reason: "no 5-minute bars after the entry",
    };
  }

  for (const bar of window) {
    if (bar.l <= position.stop) {
      const exit = bar.o < position.stop ? bar.o : position.stop;
      return {
        status: "stop",
        exitPrice: round2(exit),
        pnl: round2((exit - position.entry) * position.qty),
        reason: "the stop was touched",
      };
    }
    if (bar.h >= position.target) {
      const exit = bar.o > position.target ? bar.o : position.target;
      return {
        status: "target",
        exitPrice: round2(exit),
        pnl: round2((exit - position.entry) * position.qty),
        reason: "the target was touched",
      };
    }
  }

  const last = window[window.length - 1]!;
  return {
    status: "closed",
    exitPrice: round2(last.c),
    pnl: round2((last.c - position.entry) * position.qty),
    reason: `closed at ${hhmm(spec.flatByMin)} IST`,
  };
}

/** Open positions left behind by an earlier session are void, never carried. */
export function voidIfStale(position: PaperPosition, today: string): Settlement | null {
  if (position.tradeDate >= today) return null;
  return {
    status: "void",
    exitPrice: null,
    pnl: null,
    reason: "not settled on its trade date",
  };
}

/** Realised loss so far on a day, as a positive number of rupees. */
export function realisedLoss(trades: PaperTrade[]): number {
  return trades.reduce(
    (total, trade) => (trade.pnl !== null && trade.pnl < 0 ? total + -trade.pnl : total),
    0,
  );
}

export interface PaperSummary {
  total: number;
  open: number;
  targets: number;
  stops: number;
  closed: number;
  voided: number;
  pnl: number;
  wins: number;
  losses: number;
}

/** Counts for the journal header. */
export function summarisePaper(trades: PaperTrade[]): PaperSummary {
  const summary: PaperSummary = {
    total: trades.length,
    open: 0,
    targets: 0,
    stops: 0,
    closed: 0,
    voided: 0,
    pnl: 0,
    wins: 0,
    losses: 0,
  };

  for (const trade of trades) {
    switch (trade.status) {
      case "open":
        summary.open += 1;
        break;
      case "target":
        summary.targets += 1;
        break;
      case "stop":
        summary.stops += 1;
        break;
      case "closed":
        summary.closed += 1;
        break;
      default:
        summary.voided += 1;
    }
    if (trade.pnl !== null) {
      summary.pnl = round2(summary.pnl + trade.pnl);
      if (trade.pnl > 0) summary.wins += 1;
      if (trade.pnl < 0) summary.losses += 1;
    }
  }

  return summary;
}
