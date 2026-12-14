import type { Ranking, Universe } from "../shared/types.js";

export interface ScanLine {
  main: string;
  note: string;
}

/**
 * The "Scanned x of y" lines for a two-stage Nifty 500 ranking. Returns null
 * when the numbers are not real, so the page never prints "Scanned 0 of 0".
 */
export function scanLine(ranking: Ranking, universe: Universe): ScanLine | null {
  if (universe !== "nifty500") return null;

  const total = ranking.universeSize ?? 0;
  const candidates = ranking.candidates;
  if (total <= 0 || candidates === undefined || ranking.scanned <= 0) return null;

  if (ranking.fallbackUsed) {
    return {
      main: `Batch scan unavailable. Full daily charts were used for the available symbols (${ranking.scanned} of ${total}).`,
      note: "This report used the full-chart fallback and is marked partial.",
    };
  }

  return {
    main: `Scanned ${ranking.scanned} of ${total} stocks. The strongest ${candidates} were checked in full.`,
    note: `The first pass uses closing prices only; volume is checked for the strongest ${candidates}.`,
  };
}

/** The liquidity line, or null when nothing was filtered out. */
export function illiquidLine(ranking: Ranking): string | null {
  const illiquid = ranking.illiquid ?? 0;
  if (illiquid <= 0) return null;
  return `${illiquid} stocks below the liquidity filter were not ranked.`;
}
