import type { Bar, Chart, OpeningRange, TradeStatus } from "../shared/types.js";
import { BAR_MINUTES, OR_MINUTES, type MarketSpec } from "./config.js";
import { round2 } from "./indicators.js";
import { hhmm, localParts } from "./time.js";

/** Bars of one session, indexed by 5-minute slot from the open. Gaps stay undefined. */
export type SessionSlots = (Bar | undefined)[];

export function sessionLength(spec: MarketSpec): number {
  return (spec.closeMin - spec.openMin) / BAR_MINUTES;
}

/** True when the bar starts on the 5-minute grid inside the session. */
function slotOf(bar: Bar, offsetSec: number, spec: MarketSpec): number | null {
  if ((bar.t + offsetSec) % (BAR_MINUTES * 60) !== 0) return null;
  const parts = localParts(bar.t, offsetSec);
  const slot = (parts.minutes - spec.openMin) / BAR_MINUTES;
  if (!Number.isInteger(slot) || slot < 0 || slot >= sessionLength(spec)) return null;
  return slot;
}

export function sessionSlots(chart: Chart, date: string, spec: MarketSpec): SessionSlots {
  const slots: SessionSlots = new Array<Bar | undefined>(sessionLength(spec));
  for (const bar of chart.bars) {
    if (localParts(bar.t, chart.gmtoffset).date !== date) continue;
    const slot = slotOf(bar, chart.gmtoffset, spec);
    if (slot === null || slots[slot] !== undefined) continue;
    slots[slot] = bar;
  }
  return slots;
}

export function sessionDates(chart: Chart): string[] {
  const dates = new Set<string>();
  for (const bar of chart.bars) dates.add(localParts(bar.t, chart.gmtoffset).date);
  return [...dates].sort();
}

interface SessionSetup {
  status: TradeStatus;
  reason: string;
  openingRange: OpeningRange | null;
  entry?: number;
  entryTime?: string;
  /** Epoch seconds of the entry, the close of the trigger bar. */
  entryTs?: number;
  triggerSlot?: number;
}

function isComplete(bar: Bar | undefined, nowSec: number): bar is Bar {
  return bar !== undefined && bar.t + BAR_MINUTES * 60 <= nowSec;
}

/**
 * One session's opening-range state at `nowMs`: before open, closed, range still
 * forming, expired without a trigger, or triggered with the entry price.
 */
export function evaluateSession(
  chart: Chart,
  nowMs: number,
  spec: MarketSpec,
  orMinutes: number = OR_MINUTES,
): SessionSetup {
  const nowSec = Math.floor(nowMs / 1000);
  const nowLocal = localParts(nowSec, chart.gmtoffset);

  if (nowLocal.minutes < spec.openMin) {
    return { status: "before_open", reason: `the market opens at ${hhmm(spec.openMin)}`, openingRange: null };
  }

  const slots = sessionSlots(chart, nowLocal.date, spec);
  const hasBars = slots.some((bar) => bar !== undefined);
  if (!hasBars) {
    return {
      status: "closed",
      reason: "no bars for today (market closed or holiday)",
      openingRange: null,
    };
  }

  const orCount = Math.floor(orMinutes / BAR_MINUTES);
  const orBars: Bar[] = [];
  for (let i = 0; i < orCount; i++) {
    const bar = slots[i];
    if (isComplete(bar, nowSec)) orBars.push(bar);
  }
  if (orBars.length < orCount) {
    return { status: "waiting", reason: "opening range not complete", openingRange: null };
  }

  const high = round2(Math.max(...orBars.map((bar) => bar.h)));
  const low = round2(Math.min(...orBars.map((bar) => bar.l)));
  const openingRange: OpeningRange = { high, low, bars: orBars.length, complete: true };

  for (let i = orCount; i < slots.length; i++) {
    const bar = slots[i];
    if (!isComplete(bar, nowSec)) continue;
    if (bar.c > high) {
      const startMin = spec.openMin + i * BAR_MINUTES;
      return {
        status: "triggered",
        reason: `the ${hhmm(startMin)} bar closed above the range high`,
        openingRange,
        entry: round2(bar.c),
        entryTime: hhmm(startMin + BAR_MINUTES),
        entryTs: bar.t + BAR_MINUTES * 60,
        triggerSlot: i,
      };
    }
  }

  if (nowLocal.minutes > spec.noEntriesAfterMin) {
    return {
      status: "expired",
      reason: `no close above the range high by ${hhmm(spec.noEntriesAfterMin)}`,
      openingRange,
    };
  }

  return {
    status: "waiting",
    reason: `no close above the range high ${high.toFixed(2)} yet`,
    openingRange,
  };
}
