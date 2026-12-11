import type { StopRule, TradePlan } from "../shared/types.js";
import type { MarketSpec } from "./config.js";
import { round2 } from "./indicators.js";
import { hhmm } from "./time.js";

/** Down to the tick, away from the entry. */
export function floorTick(x: number, tick: number): number {
  return round2(Math.floor(x / tick + 1e-9) * tick);
}

/** To the nearest tick. */
export function roundTick(x: number, tick: number): number {
  return round2(Math.round(x / tick + 1e-9) * tick);
}

type PlanResult = { ok: true; plan: TradePlan } | { ok: false; error: string };

/** Stop from the opening range, risk per share, target at `targetR` times the risk. */
export function buildPlan(
  entry: number,
  orHigh: number,
  orLow: number,
  stopRule: StopRule,
  targetR: number,
  spec: MarketSpec,
): PlanResult {
  const stopRaw = stopRule === "or-mid" ? (orHigh + orLow) / 2 : orLow;
  const stop = floorTick(stopRaw, spec.tick);
  const riskPerShare = round2(entry - stop);

  if (!(riskPerShare > 0)) {
    return { ok: false, error: "the stop is not below the entry, so there is no risk to size" };
  }

  const target = roundTick(entry + targetR * riskPerShare, spec.tick);

  return {
    ok: true,
    plan: { stop, riskPerShare, target, targetR, stopRule, flatBy: hhmm(spec.flatByMin) },
  };
}
