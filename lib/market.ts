import type { Bar, IndexQuote } from "../shared/types.js";
import { round2 } from "./indicators.js";
import { IST_OFFSET_SEC, localParts } from "./time.js";

/** Quote for one index from the last two daily closes. */
export function indexQuote(
  name: string,
  symbol: string,
  bars: Bar[],
  offsetSec: number = IST_OFFSET_SEC,
): IndexQuote | null {
  if (bars.length < 2) return null;
  const last = bars[bars.length - 1]!;
  const prev = bars[bars.length - 2]!;
  if (!Number.isFinite(last.c) || !(prev.c > 0)) return null;

  return {
    name,
    symbol,
    close: round2(last.c),
    chgPct: round2((last.c / prev.c - 1) * 100),
    asOf: localParts(last.t, offsetSec).date,
    high: round2(Math.max(last.h, last.c)),
    low: round2(Math.min(last.l, last.c)),
  };
}
