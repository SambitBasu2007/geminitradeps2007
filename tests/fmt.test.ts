import { describe, expect, it } from "vitest";
import {
  dateLabel,
  level,
  pct,
  price,
  prob,
  rupee,
  shortDate,
  shortSymbol,
  signClass,
  timeIst,
} from "../src/fmt.js";

describe("fmt", () => {
  it("formats rupees and dollars", () => {
    expect(rupee(1200)).toBe("\u20b91,200.00");
    expect(price("TCS.NS", 1200)).toBe("\u20b91,200.00");
    expect(price("TSLA", 400)).toBe("$400.00");
  });

  it("signs percentages with two decimals", () => {
    expect(pct(1.2)).toBe("+1.20%");
    expect(pct(-0.8)).toBe("-0.80%");
    expect(pct(0)).toBe("+0.00%");
  });

  it("labels dates and IST times", () => {
    expect(dateLabel("2026-12-10")).toBe("10 Dec 2026");
    expect(shortDate("2026-12-10")).toBe("10 Dec");
    expect(timeIst("2026-12-10T02:42:00Z")).toBe("08:12 IST");
  });

  it("shortens symbols and classifies signs", () => {
    expect(shortSymbol("TCS.NS")).toBe("TCS");
    expect(shortSymbol("^NSEI")).toBe("^NSEI");
    expect(signClass(1)).toBe("up");
    expect(signClass(-1)).toBe("down");
    expect(signClass(0)).toBe("");
  });

  it("formats index levels with Indian grouping", () => {
    expect(level(26027.65)).toBe("26,027.65");
  });

  it("formats Monte Carlo probabilities as percentages", () => {
    expect(prob(0.523)).toBe("52.3%");
    expect(prob(1)).toBe("100.0%");
    expect(prob(Number.NaN)).toBe("n/a");
  });
});
