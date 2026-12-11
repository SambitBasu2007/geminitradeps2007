import { afterEach, describe, expect, it } from "vitest";
import { NSE_HOLIDAYS } from "../lib/holidaysData.js";
import { holidaysConfigured, isTradingDay } from "../lib/holidays.js";

afterEach(() => {
  NSE_HOLIDAYS.length = 0;
});

describe("isTradingDay", () => {
  it("rejects Saturday and Sunday", () => {
    expect(isTradingDay("2026-12-12")).toBe(false);
    expect(isTradingDay("2026-12-13")).toBe(false);
  });

  it("accepts a normal weekday", () => {
    expect(isTradingDay("2026-12-14")).toBe(true);
  });

  it("rejects a listed NSE holiday", () => {
    NSE_HOLIDAYS.push("2026-12-14");

    expect(isTradingDay("2026-12-14")).toBe(false);
  });
});

describe("holidaysConfigured", () => {
  it("is false for an empty list", () => {
    expect(holidaysConfigured("2026-12-10")).toBe(false);
  });

  it("is true only when a listed date is today or later", () => {
    NSE_HOLIDAYS.push("2026-12-01");
    expect(holidaysConfigured("2026-12-10")).toBe(false);

    NSE_HOLIDAYS.push("2026-12-25");
    expect(holidaysConfigured("2026-12-10")).toBe(true);
  });
});
