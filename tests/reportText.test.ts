import { describe, expect, it } from "vitest";
import type { IndexQuote, RankedStock, Ranking, ReportContent, Review } from "../shared/types.js";
import { reportToText } from "../lib/reportText.js";

const market: IndexQuote[] = [
  { name: "NIFTY 50", symbol: "^NSEI", close: 26027.65, chgPct: 0.41, asOf: "2026-12-09" },
  { name: "BANK NIFTY", symbol: "^NSEBANK", close: 58900.1, chgPct: -0.22, asOf: "2026-12-09" },
  { name: "INDIA VIX", symbol: "^INDIAVIX", close: 12.4, chgPct: -2.1, asOf: "2026-12-09" },
  { name: "S&P 500", symbol: "^GSPC", close: 6812.3, chgPct: 0.58, asOf: "2026-12-09" },
  { name: "NASDAQ", symbol: "^IXIC", close: 22150.75, chgPct: 0.94, asOf: "2026-12-09" },
];

const symbols = [
  "RELIANCE.NS",
  "TCS.NS",
  "INFY.NS",
  "HDFCBANK.NS",
  "ICICIBANK.NS",
  "SBIN.NS",
  "ITC.NS",
  "LT.NS",
  "AXISBANK.NS",
  "MARUTI.NS",
  "TITAN.NS",
  "SUNPHARMA.NS",
  "CIPLA.NS",
  "NTPC.NS",
  "ONGC.NS",
  "TATASTEEL.NS",
  "JSWSTEEL.NS",
  "GRASIM.NS",
  "HINDALCO.NS",
  "BEL.NS",
];

function ranking(): Ranking {
  const all: RankedStock[] = symbols.map((symbol, i) => ({
    rank: i + 1,
    symbol,
    score: 100 - i * 4,
    stats: {
      close: 1200 + i * 37.5,
      chgPct: i % 3 === 0 ? 2.7 : -0.6,
      chg5Pct: 3.1,
      volX: 1.8,
      rsi: 62,
      sma20: 1180,
      asOf: "2026-12-09",
    },
    why: i === 0 ? ["above 20d avg", "RSI 62"] : i < 5 ? ["above 20d avg"] : [],
  }));

  return {
    all,
    unavailable: ["ZOMATO.NS", "PAYTM.NS"],
    scanned: 22,
    weakDay: false,
    bestScore: 100,
  };
}

const review: Review = {
  rows: [
    { symbol: "RELIANCE.NS", morningRank: 1, morningScore: 100, closeThen: 1200, closeNow: 1232.4, changePct: 2.7 },
    { symbol: "TCS.NS", morningRank: 2, morningScore: 96, closeThen: 1237.5, closeNow: 1225.95, changePct: -0.93 },
  ],
  topCount: 2,
  topUp: 1,
  topAvgChangePct: 0.89,
  niftyChangePct: 0.41,
  note: "One day of results proves nothing; this only tracks what happened.",
};

function morning(): ReportContent {
  return { market, ranking: ranking(), review: null, aiText: "A calm opening tone." };
}

function evening(): ReportContent {
  return { market, ranking: ranking(), review, aiText: "A mixed day overall." };
}

describe("reportToText", () => {
  it("matches the stored morning report", () => {
    expect(reportToText("morning", "2026-12-10", morning())).toMatchSnapshot();
  });

  it("matches the stored evening report", () => {
    expect(reportToText("evening", "2026-12-10", evening())).toMatchSnapshot();
  });

  it("writes the header first and puts the AI outlook after the indices", () => {
    const text = reportToText("morning", "2026-12-10", morning());
    const blocks = text.split("\n\n");

    expect(blocks[0]).toBe("MORNING REPORT 2026-12-10");
    expect(blocks[1]?.startsWith("NIFTY 50: 26027.65 (+0.41%) as of 2026-12-09")).toBe(true);
    expect(blocks[2]).toBe("AI OUTLOOK\nA calm opening tone.");
  });

  it("uses the rupee sign for Indian stocks and a dollar otherwise", () => {
    const content = morning();
    content.ranking = {
      ...content.ranking,
      all: content.ranking.all.map((row, i) =>
        i === 0 ? { ...row, symbol: "TSLA", stats: { ...row.stats, close: 400 } } : row,
      ),
    };

    const text = reportToText("morning", "2026-12-10", content);

    expect(text).toContain("1. TSLA: $400.00");
    expect(text).toContain("2. TCS.NS: \u20b91237.50");
  });

  it("handles a null AI text", () => {
    const text = reportToText("morning", "2026-12-10", { ...morning(), aiText: null });

    expect(text).toContain("AI OUTLOOK\nAI outlook unavailable.");
  });

  it("reports missing quotes as unavailable", () => {
    const text = reportToText("morning", "2026-12-10", { ...morning(), market: null });

    for (const name of ["NIFTY 50", "BANK NIFTY", "INDIA VIX", "S&P 500", "NASDAQ"]) {
      expect(text).toContain(`${name}: data unavailable`);
    }
    expect(text).not.toContain("as of");
  });

  it("adds the weak-day line and the unavailable list", () => {
    const content = morning();
    content.ranking = { ...content.ranking, weakDay: true, bestScore: 42 };

    const text = reportToText("morning", "2026-12-10", content);

    expect(text).toContain("SCANNED 22 stocks: 20 ok, 2 unavailable");
    expect(text).toContain("Weak day: the best score is only 42/100. Treat the list with extra caution.");
    expect(text).toContain("Unavailable: ZOMATO.NS, PAYTM.NS");
  });

  it("skips the review block when the evening has no review", () => {
    const text = reportToText("evening", "2026-12-10", { ...evening(), review: null });

    expect(text).toContain("EVENING REPORT 2026-12-10");
    expect(text).not.toContain("REVIEW OF THIS MORNING'S TOP 5");
  });

  it("ends with the exact disclaimer footer", () => {
    const text = reportToText("morning", "2026-12-10", morning());

    expect(text.endsWith(
      "Data: Yahoo Finance (unofficial, may be delayed). Scores are a rule-based ranking of daily-chart " +
        "strength, not a prediction or a guarantee, and have not been backtested. Not financial advice.",
    )).toBe(true);
  });
});
