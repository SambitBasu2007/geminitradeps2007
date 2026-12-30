import { IN } from "../lib/config.js";
import { isTradingDay } from "../lib/holidays.js";
import { hhmm, istDate, istMinutes } from "../lib/time.js";

export interface MarketPhase {
  title: string;
  text: string;
  /** True while an opening-range check can lead to a new entry. */
  canCheck: boolean;
}

/** Reports are expected by this time; the schedule can run up to 15 minutes late. */
const MORNING_DUE_MIN = 480;

/** Where the trading day stands now, and what is worth doing. */
export function marketPhase(nowMs: number): MarketPhase {
  if (!isTradingDay(istDate(nowMs))) {
    return { title: "Market closed today", text: "Weekend or NSE holiday.", canCheck: false };
  }
  const now = istMinutes(nowMs);
  if (now < IN.openMin) {
    return {
      title: "Before open",
      text: `Opens at ${hhmm(IN.openMin)} IST. Pick a few stocks to watch.`,
      canCheck: false,
    };
  }
  if (now < IN.noEntriesBeforeMin) {
    return {
      title: "Opening range forming",
      text: `Checks are useful from ${hhmm(IN.noEntriesBeforeMin)} IST.`,
      canCheck: false,
    };
  }
  if (now <= IN.noEntriesAfterMin) {
    return {
      title: "Check window open",
      text: `New entries until ${hhmm(IN.noEntriesAfterMin)} IST.`,
      canCheck: true,
    };
  }
  if (now < IN.closeMin) {
    return {
      title: "No new entries",
      text: `Be flat by ${hhmm(IN.flatByMin)} IST. Market closes at ${hhmm(IN.closeMin)}.`,
      canCheck: false,
    };
  }
  return {
    title: "Market closed",
    text: "The evening report arrives at about 16:30 IST.",
    canCheck: false,
  };
}

/** True when today's morning report should exist but the newest one is older. */
export function reportOverdue(newestRunDate: string, nowMs: number): boolean {
  const today = istDate(nowMs);
  return isTradingDay(today) && istMinutes(nowMs) >= MORNING_DUE_MIN && newestRunDate < today;
}
