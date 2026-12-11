import { describe, expect, it } from "vitest";
import type { Sizing, TradePlan, TradeSettings } from "../shared/types.js";
import { IN } from "../lib/config.js";
import { riskVerdict } from "../lib/risk.js";
import { sizePosition } from "../lib/sizing.js";

const base: TradeSettings = {
  budget: 100_000,
  maxLossPerTrade: 1_000,
  maxDailyLoss: 3_000,
  maxOrder: 60_000,
};

const plan: TradePlan = {
  stop: 95,
  riskPerShare: 5,
  target: 110,
  targetR: 1,
  stopRule: "or-mid",
  flatBy: "15:15",
};

function sizing(qty: number): Sizing {
  return {
    qty,
    boundBy: "max loss",
    cost: qty * 100,
    maxLoss: qty * 5,
    limits: [],
    refusal: null,
  };
}

describe("personal sizing rules", () => {
  it("uses the saved cash buffer and position cap instead of the constants", () => {
    const wide = sizePosition(100, 5, {
      ...base,
      maxLossPerTrade: 100_000,
      maxOrder: 200_000,
      maxPositionPct: 100,
      cashBufferPct: 0,
    });
    const tight = sizePosition(100, 5, {
      ...base,
      maxLossPerTrade: 100_000,
      maxOrder: 200_000,
      maxPositionPct: 100,
      cashBufferPct: 50,
    });

    expect(wide.qty).toBe(1_000);
    expect(wide.boundBy).toBe("position cap");
    expect(tight.qty).toBe(500);
    expect(tight.boundBy).toBe("cash");
  });

  it("changes the quantity and the bound label when the position cap falls", () => {
    const wide = sizePosition(100, 5, { ...base, maxPositionPct: 75 });
    const tight = sizePosition(100, 5, { ...base, maxPositionPct: 10 });

    expect(wide.qty).toBe(200);
    expect(wide.boundBy).toBe("max loss");
    expect(tight.qty).toBe(100);
    expect(tight.boundBy).toBe("position cap");
  });
});

describe("personal minimum reward to risk", () => {
  it("blocks a 1R plan when the saved minimum is 2", () => {
    const verdict = riskVerdict({
      sizing: sizing(10),
      plan,
      settings: { ...base, minRewardRisk: 2 },
      spec: IN,
      nowMinute: 600,
      lastBarAgeMin: 1,
      verdict: "Leans toward the target",
    });

    expect(verdict.pass).toBe(false);
    expect(verdict.blocks).toContain("reward to risk 1 is below 2.0");
  });
});
