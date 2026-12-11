import { describe, expect, it } from "vitest";
import type { IndexQuote, RankedStock, Ranking, Review } from "../shared/types.js";
import {
  MAX_PAYLOAD,
  buildPrompt,
  compactEvening,
  compactExplain,
  compactMorning,
} from "../lib/prompts.js";

const market: IndexQuote[] = [
  { name: "NIFTY 50", symbol: "^NSEI", close: 26027.65, chgPct: 0.41, asOf: "2026-12-08" },
  { name: "INDIA VIX", symbol: "^INDIAVIX", close: 12.4, chgPct: -2.1, asOf: "2026-12-08" },
];

function ranking(count: number): Ranking {
  const all: RankedStock[] = Array.from({ length: count }, (_, i) => ({
    rank: i + 1,
    symbol: `S${i + 1}.NS`,
    score: 100 - i,
    stats: {
      close: 100 + i,
      chgPct: 1.5,
      chg5Pct: 2.2,
      volX: 2,
      rsi: 60,
      sma20: 99,
      asOf: "2026-12-08",
    },
    why: ["above 20d avg", "20d > 50d avg", "above 200d avg", "RSI 60", "at 20d high", "vol 2.0x"],
  }));
  return { all, unavailable: [], scanned: count, weakDay: false, bestScore: 100 };
}

const review: Review = {
  rows: [
    { symbol: "S1.NS", morningRank: 1, morningScore: 100, closeThen: 100, closeNow: 103, changePct: 3 },
  ],
  topCount: 1,
  topUp: 1,
  topAvgChangePct: 3,
  niftyChangePct: 0.41,
  note: "One day of results proves nothing; this only tracks what happened.",
};

describe("buildPrompt", () => {
  it("puts the shared rules, the task and the data together", () => {
    const prompt = buildPrompt("morning", '{"market":[]}');

    expect(prompt).toContain("never use the words sure shot, guaranteed or will go up");
    expect(prompt).toContain("Write the MORNING outlook");
    expect(prompt.endsWith("DATA:\n{\"market\":[]}")).toBe(true);
  });

  it("uses the evening and explain tasks", () => {
    expect(buildPrompt("evening", "{}")).toContain("Write the EVENING summary");
    expect(buildPrompt("explain", "{}")).toContain("Explain this single-stock opening-range check");
  });
});

describe("compactors", () => {
  it("keep a 50-stock morning payload under 6,000 characters", () => {
    const payload = compactMorning(market, ranking(50));

    expect(payload.length).toBeLessThan(MAX_PAYLOAD);
    const parsed = JSON.parse(payload) as { top: Array<{ symbol: string }>; next: unknown[] };
    expect(parsed.top).toHaveLength(5);
    expect(parsed.next).toHaveLength(15);
    expect((parsed.next[0] as Record<string, unknown>).close).toBeUndefined();
  });

  it("drops the exchange suffix from stock symbols", () => {
    const payload = compactMorning(market, ranking(3));
    const parsed = JSON.parse(payload) as { top: Array<{ symbol: string }> };

    expect(parsed.top.map((row) => row.symbol)).toEqual(["S1", "S2", "S3"]);
    expect(payload).not.toContain(".NS");
  });

  it("honours the owner's top and next counts", () => {
    const payload = compactMorning(market, ranking(50), { topN: 7, nextN: 20 });
    const parsed = JSON.parse(payload) as { top: unknown[]; next: unknown[] };
    const evening = JSON.parse(compactEvening(market, ranking(50), review, { topN: 7 })) as {
      top: unknown[];
    };

    expect(parsed.top).toHaveLength(7);
    expect(parsed.next).toHaveLength(20);
    expect(evening.top).toHaveLength(7);
  });

  it("crosses the cap with the explain task and trims per-session trades", () => {
    const payload = compactExplain(fakeCheck(120));

    expect(payload.length).toBeLessThan(MAX_PAYLOAD);
    expect(payload).toContain("\"verdict\"");
  });
});

describe("compactEvening", () => {
  it("adds the review and drops the contenders", () => {
    const payload = compactEvening(market, ranking(50), review) as string;
    const parsed = JSON.parse(payload) as Record<string, unknown>;

    expect(parsed.review).toBeDefined();
    expect(parsed.next).toBeUndefined();
    expect(payload.length).toBeLessThan(MAX_PAYLOAD);
  });
});

function fakeCheck(tradeCount: number) {
  return {
    symbol: "TSLA",
    asOf: "2026-10-19",
    status: "triggered" as const,
    reason: "the 10:10 bar closed above the range high",
    openingRange: { high: 362.18, low: 354.47, bars: 3, complete: true },
    entry: 364.18,
    entryTime: "10:15",
    plan: { stop: 358.32, riskPerShare: 5.86, target: 375.9, targetR: 2, stopRule: "or-mid" as const, flatBy: "15:55" },
    replay: {
      history: {
        sessions: 59,
        triggered: tradeCount,
        target: 10,
        stop: 20,
        close: tradeCount - 30,
        green: 14,
        avgR: -0.12,
        trades: Array.from({ length: tradeCount }, (_, i) => ({
          date: `2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
          time: "10:00",
          entry: 300,
          stop: 295,
          target: 310,
          outcome: "close" as const,
          R: 0.1,
        })),
      },
      monteCarlo: {
        replays: 10_000,
        seed: 19,
        pTarget: 0.2,
        pStop: 0.15,
        pNeither: 0.65,
        pGreen: 0.45,
        medianClose: 366.1,
        p5Close: 350.2,
        p95Close: 380.9,
        avgR: -0.05,
      },
      verdict: "Leans toward the target",
      note: "65.0% of the replays hit neither level. A simulation from this stock's own recent sessions. It is not a prediction.",
    },
    sizing: { qty: 164, boundBy: "max order", cost: 59_725.52, maxLoss: 961.04, limits: [], refusal: null },
    risk: { pass: true, blocks: [], warnings: ["max daily loss is shown but not enforced in this version"] },
  };
}
