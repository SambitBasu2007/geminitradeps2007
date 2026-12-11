import { describe, expect, it } from "vitest";
import type { RankedStock, TradeCheckResult } from "../shared/types.js";
import { checksCsv, csvCell, csvDocument, rankingCsv } from "../src/csv.js";
import { MAX_PINS, togglePin } from "../src/pins.js";

describe("CSV cells", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("prefixes formula-looking text and leaves numbers alone", () => {
    for (const value of ["=SUM(A1)", "+1+1", "-2+3", "@cmd"]) {
      expect(csvCell(value)).toBe(`'${value}`);
    }
    expect(csvCell(-2)).toBe("-2");
    expect(csvCell(null)).toBe("");
  });

  it("joins a document with CRLF and a final newline", () => {
    expect(csvDocument(["a", "b"], [[1, "x,y"]])).toBe('a,b\r\n1,"x,y"\r\n');
  });
});

const row: RankedStock = {
  rank: 1,
  symbol: "TCS.NS",
  score: 88,
  stats: {
    close: 4100.5,
    chgPct: 1.25,
    chg5Pct: 2.5,
    rsi: 62.4,
    volX: 1.8,
    fromHigh20: -3.2,
    asOf: "2026-12-10",
  },
  why: ["above 20d avg", "RSI 62"],
};

describe("ranking and check exports", () => {
  it("writes the ranking columns in the page's order", () => {
    const lines = rankingCsv([row]).trim().split("\r\n");

    expect(lines[0]).toBe(
      "rank,symbol,score,close,day change %,5-day change %,RSI,volume vs average,from 20-day high %,reasons",
    );
    expect(lines[1]).toBe(
      "1,TCS.NS,88,4100.5,1.25,2.50,62.4,1.80,-3.20,above 20d avg; RSI 62",
    );
  });

  it("neutralises a formula-looking reason", () => {
    const nasty = { ...row, why: ["=HYPERLINK(\"x\")"] };
    const text = rankingCsv([nasty]);

    expect(text).toContain("'=HYPERLINK");
    expect(text).toContain('""x""');
  });

  it("exports saved checks with a verdict", () => {
    const result: TradeCheckResult = {
      symbol: "TCS.NS",
      asOf: "2026-12-10",
      status: "triggered",
      reason: "triggered",
      openingRange: { high: 100, low: 90, bars: 3, complete: true },
      entry: 101,
      entryTs: 1_800_000_000,
      plan: { stop: 95, riskPerShare: 6, target: 113, targetR: 2, stopRule: "or-mid", flatBy: "15:15" },
      sizing: { qty: 8, boundBy: "max loss", cost: 808, maxLoss: 48, limits: [], refusal: null },
      risk: { pass: true, blocks: [], warnings: [] },
    };
    const text = checksCsv([
      { symbol: "TCS.NS", created_at: "2026-12-10T04:30:00Z", result, ai_text: null },
    ]);

    expect(text.split("\r\n")[0]).toContain("date,symbol,status,verdict");
    expect(text).toContain("2026-12-10,TCS.NS,triggered,PASS,101,95,113,8");
  });
});

describe("pins", () => {
  it("adds, removes and enforces the ten-pin limit", () => {
    let pins: string[] = [];
    for (let i = 0; i < MAX_PINS; i++) {
      const change = togglePin(pins, `S${i}.NS`);
      expect(change.error).toBeNull();
      pins = change.pinned;
    }

    const blocked = togglePin(pins, "EXTRA.NS");
    expect(blocked.error).toBe("You can pin at most 10 stocks.");
    expect(blocked.pinned).toHaveLength(MAX_PINS);

    const removed = togglePin(pins, "S0.NS");
    expect(removed.error).toBeNull();
    expect(removed.pinned).not.toContain("S0.NS");
    expect(removed.pinned).toHaveLength(MAX_PINS - 1);
  });
});
