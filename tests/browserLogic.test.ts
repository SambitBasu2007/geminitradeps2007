import { describe, expect, it } from "vitest";
import type { RankedStock } from "../shared/types.js";
import { marketPhase, reportOverdue } from "../src/phase.js";
import { checkHash, parseRoute } from "../src/router.js";
import { nextSort, sortStocks } from "../src/stockTable.js";

const at = (time: string, date = "2026-12-14"): number => Date.parse(`${date}T${time}:00+05:30`);

describe("marketPhase", () => {
  it("follows the trading day", () => {
    expect(marketPhase(at("08:00")).title).toBe("Before open");
    expect(marketPhase(at("09:30")).title).toBe("Opening range forming");
    expect(marketPhase(at("09:45"))).toMatchObject({ title: "Check window open", canCheck: true });
    expect(marketPhase(at("15:10")).title).toBe("No new entries");
    expect(marketPhase(at("15:30")).title).toBe("Market closed");
    expect(marketPhase(at("11:00", "2026-12-13")).title).toBe("Market closed today");
    expect(marketPhase(at("11:00", "2027-01-26")).title).toBe("Market closed today");
  });

  it("flags a missing morning report only after it is due on a trading day", () => {
    expect(reportOverdue("2026-12-11", at("07:45"))).toBe(false);
    expect(reportOverdue("2026-12-11", at("08:05"))).toBe(true);
    expect(reportOverdue("2026-12-14", at("08:05"))).toBe(false);
    expect(reportOverdue("2026-12-11", at("12:00", "2026-12-13"))).toBe(false);
  });
});

it("carries a symbol to the Check page, including an ampersand", () => {
  expect(parseRoute(checkHash("M&M.NS"))).toMatchObject({ page: "check", symbol: "M&M.NS" });
});

describe("sorting", () => {
  const row = (rank: number, symbol: string, rsi?: number): RankedStock => ({
    rank, symbol, score: 50, why: [], stats: { close: 1, chgPct: 0, rsi, asOf: "" },
  });
  const rows = [row(1, "B", 40), row(2, "A"), row(3, "C", 60)];

  it("keeps missing figures last in both directions", () => {
    const order = (descending: boolean) =>
      sortStocks(rows, { key: "rsi", descending }).map((item) => item.symbol).join("");
    expect(order(true)).toBe("CBA");
    expect(order(false)).toBe("BCA");
  });

  it("starts figures at the largest and flips on a second click", () => {
    const first = nextSort({ key: "rank", descending: false }, "score");
    expect(first).toEqual({ key: "score", descending: true });
    expect(nextSort(first, "score").descending).toBe(false);
  });
});
