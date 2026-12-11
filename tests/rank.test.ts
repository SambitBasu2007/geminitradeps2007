import { describe, expect, it } from "vitest";
import type { StockStats } from "../shared/types.js";
import { buildRanking, nextOf, topOf } from "../lib/rank.js";

const AS_OF = "2026-10-19";

function perfect(chgPct: number): StockStats {
  return {
    close: 120,
    chgPct,
    volX: 2,
    rsi: 62,
    sma20: 110,
    sma50: 105,
    sma200: 100,
    fromHigh20: 0.5,
    asOf: AS_OF,
  };
}

function weak(): StockStats {
  return {
    close: 90,
    chgPct: -2,
    volX: 0.5,
    rsi: 40,
    sma20: 100,
    sma50: 105,
    sma200: 110,
    fromHigh20: 12,
    asOf: AS_OF,
  };
}

describe("buildRanking", () => {
  it("breaks score ties by change, then by symbol", () => {
    const ranking = buildRanking({
      BBB: perfect(1.5),
      AAA: perfect(2),
      CCC: perfect(2),
    });

    expect(ranking.all.map((row) => row.symbol)).toEqual(["AAA", "CCC", "BBB"]);
    expect(ranking.all.map((row) => row.rank)).toEqual([1, 2, 3]);
  });

  it("lists unavailable symbols, counts them and reports the best score", () => {
    const ranking = buildRanking({ A: perfect(1), B: null });

    expect(ranking.all).toHaveLength(1);
    expect(ranking.unavailable).toEqual(["B"]);
    expect(ranking.scanned).toBe(2);
    expect(ranking.bestScore).toBe(100);
    expect(ranking.weakDay).toBe(false);
  });

  it("flags a weak day when the best score is under 50", () => {
    const ranking = buildRanking({ A: weak(), B: weak() });

    expect(ranking.bestScore).toBe(0);
    expect(ranking.weakDay).toBe(true);
  });

  it("splits picks and contenders", () => {
    const stats: Record<string, StockStats> = {};
    for (let i = 0; i < 25; i++) {
      stats[`S${String(i).padStart(2, "0")}`] = perfect(2.9 - i * 0.1);
    }

    const ranking = buildRanking(stats);

    expect(topOf(ranking)).toHaveLength(5);
    expect(nextOf(ranking)).toHaveLength(15);
    expect(topOf(ranking)[0]!.symbol).toBe("S00");
    expect(nextOf(ranking)[0]!.rank).toBe(6);
  });

  it("handles an empty scan", () => {
    const ranking = buildRanking({});

    expect(ranking.all).toEqual([]);
    expect(ranking.bestScore).toBeNull();
    expect(ranking.weakDay).toBe(false);
    expect(ranking.scanned).toBe(0);
  });
});
