import { describe, expect, it } from "vitest";
import type { RankedStock, StockStats } from "../shared/types.js";
import { reviewPicks } from "../lib/review.js";

const TODAY = "2026-10-19";
const YESTERDAY = "2026-10-18";

function stat(close: number, asOf = TODAY): StockStats {
  return { close, chgPct: 0, asOf };
}

function morningPicks(count: number): RankedStock[] {
  return Array.from({ length: count }, (_, i) => ({
    rank: i + 1,
    symbol: `S${i + 1}`,
    score: 100 - i,
    stats: stat(100 + i, YESTERDAY),
    why: [],
  }));
}

describe("reviewPicks", () => {
  it("ignores stale evening data and computes the top-5 aggregates", () => {
    const morning = morningPicks(20);
    const evening: Record<string, StockStats | null> = {};

    for (let i = 1; i <= 20; i++) {
      const then = 100 + (i - 1);
      evening[`S${i}`] = stat(i <= 10 ? then * 1.05 : then * 0.98);
    }
    evening.S3 = stat(500, YESTERDAY); // stale, must be skipped

    const review = reviewPicks(morning, evening, TODAY, 0.75);

    expect(review.rows).toHaveLength(19);
    expect(review.rows.map((row) => row.symbol)).not.toContain("S3");
    expect(review.rows[0]!.changePct).toBeCloseTo(5, 5);
    expect(review.topCount).toBe(4);
    expect(review.topUp).toBe(4);
    expect(review.topAvgChangePct).toBeCloseTo(5, 5);
    expect(review.niftyChangePct).toBe(0.75);
    expect(review.note).toBe("One day of results proves nothing; this only tracks what happened.");
  });

  it("only reviews the morning top 20", () => {
    const morning = morningPicks(25);
    const evening: Record<string, StockStats | null> = {};
    for (let i = 1; i <= 25; i++) evening[`S${i}`] = stat(110);

    const review = reviewPicks(morning, evening, TODAY, null);

    expect(review.rows).toHaveLength(20);
    expect(review.rows.map((row) => row.symbol)).not.toContain("S21");
  });

  it("returns an empty review when every evening quote is stale", () => {
    const morning = morningPicks(20);
    const evening: Record<string, StockStats | null> = {};
    for (let i = 1; i <= 20; i++) evening[`S${i}`] = stat(120, YESTERDAY);

    const review = reviewPicks(morning, evening, TODAY, null);

    expect(review.rows).toEqual([]);
    expect(review.topCount).toBe(0);
    expect(review.topUp).toBe(0);
    expect(review.topAvgChangePct).toBeNull();
  });
});
