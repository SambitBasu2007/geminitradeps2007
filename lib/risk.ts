import type { RiskVerdict, Sizing, TradePlan, TradeSettings } from "../shared/types.js";
import { MAX_ENTRY_DRIFT_R, MIN_REWARD_RISK, type MarketSpec } from "./config.js";
import { hhmm } from "./time.js";

interface RiskInput {
  sizing: Sizing;
  plan: TradePlan;
  settings: TradeSettings;
  spec: MarketSpec;
  nowMinute: number;
  lastBarAgeMin: number;
  verdict: string;
  /** What happened since the entry; omitted means nothing yet. */
  outcome?: "live" | "stop" | "target";
  /** Latest price minus the entry price. */
  drift?: number;
}

/** PASS or BLOCK. Warnings never block. */
export function riskVerdict(input: RiskInput): RiskVerdict {
  const { sizing, plan, settings, spec, nowMinute, lastBarAgeMin, verdict } = input;
  const blocks: string[] = [];
  const warnings: string[] = [];

  if (input.outcome === "stop") {
    blocks.push("the stop was already touched after this entry, so the setup is over");
  } else if (input.outcome === "target") {
    blocks.push("the target was already touched after this entry, so the move is done");
  } else if ((input.drift ?? 0) > MAX_ENTRY_DRIFT_R * plan.riskPerShare) {
    blocks.push(
      `the price is already ${(input.drift ?? 0).toFixed(2)} above the entry, too far to use this plan`,
    );
  }

  if (sizing.qty < 1) blocks.push("position size is below one share");

  const minimumRewardRisk = settings.minRewardRisk ?? MIN_REWARD_RISK;
  if (plan.targetR < minimumRewardRisk) {
    blocks.push(`reward to risk ${plan.targetR} is below ${minimumRewardRisk.toFixed(1)}`);
  }

  if (nowMinute < spec.noEntriesBeforeMin) {
    blocks.push(`too early: no new entries before ${hhmm(spec.noEntriesBeforeMin)}`);
  } else if (nowMinute > spec.noEntriesAfterMin) {
    blocks.push(`too late: no new entries after ${hhmm(spec.noEntriesAfterMin)}`);
  }

  if (sizing.cost > settings.maxOrder) {
    blocks.push(
      `order cost ${sizing.cost.toFixed(2)} is above the max order ${settings.maxOrder.toFixed(2)}`,
    );
  }

  if (verdict.startsWith("Leans toward the stop") || verdict.startsWith("Strongly toward the stop")) {
    warnings.push(`replay odds: ${verdict.toLowerCase()}`);
  }
  if (lastBarAgeMin > 15) {
    warnings.push("the last bar is more than 15 minutes old; Yahoo may lag");
  }

  return { pass: blocks.length === 0, blocks, warnings };
}
