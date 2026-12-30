import type { Bar, Chart, TradeCheckResult, TradeSettings } from "../shared/types.js";
import { BAR_MINUTES, type MarketSpec } from "./config.js";
import { buildPlan } from "./exit.js";
import { round2 } from "./indicators.js";
import { settlePaperTrade } from "./paper.js";
import { evaluateSession, sessionSlots } from "./orb.js";
import { runReplay } from "./replay.js";
import { riskVerdict } from "./risk.js";
import { sizePosition } from "./sizing.js";
import { localParts } from "./time.js";

interface TradeCheckInput {
  chart: Chart;
  nowMs: number;
  spec: MarketSpec;
  settings: TradeSettings;
  stop?: "or-mid" | "or-low";
  targetR?: number;
  replays?: number;
  seed?: number;
}

/** Full single-stock check: opening range, entry, exit plan, replays, sizing, verdict. */
export function tradeCheck(input: TradeCheckInput): TradeCheckResult {
  const { chart, nowMs, spec, settings } = input;
  const stopRule = input.stop ?? "or-mid";
  const targetR = input.targetR ?? 2;
  const replays = input.replays ?? 10_000;
  const seed = input.seed ?? 19;

  const nowSec = Math.floor(nowMs / 1000);
  const nowLocal = localParts(nowSec, chart.gmtoffset);
  const asOf = nowLocal.date;

  const setup = evaluateSession(chart, nowMs, spec);
  const base: TradeCheckResult = {
    symbol: chart.symbol,
    asOf,
    status: setup.status,
    reason: setup.reason,
    openingRange: setup.openingRange,
  };

  if (
    setup.status !== "triggered" ||
    setup.entry === undefined ||
    setup.triggerSlot === undefined ||
    setup.entryTime === undefined ||
    !setup.openingRange
  ) {
    return base;
  }

  const entry = setup.entry;
  const planned = buildPlan(
    entry,
    setup.openingRange.high,
    setup.openingRange.low,
    stopRule,
    targetR,
    spec,
  );
  if (!planned.ok) {
    return {
      ...base,
      entry,
      entryTime: setup.entryTime,
      entryTs: setup.entryTs,
      reason: planned.error,
    };
  }

  const plan = planned.plan;
  const replay = runReplay(chart, asOf, spec, {
    stopRule,
    targetR,
    entry,
    stop: plan.stop,
    target: plan.target,
    triggerSlot: setup.triggerSlot,
    replays,
    seed,
  });
  const sizing = sizePosition(entry, plan.riskPerShare, settings);

  const slots = sessionSlots(chart, asOf, spec);
  let lastStart = spec.openMin;
  for (let i = slots.length - 1; i >= 0; i--) {
    const bar = slots[i];
    if (bar && bar.t + BAR_MINUTES * 60 <= nowSec) {
      lastStart = spec.openMin + i * BAR_MINUTES;
      break;
    }
  }

  // What the price has done since the trigger. Bars that start at or after
  // `nowSec` are ignored; the bar still forming supplies the latest price.
  const seen = slots.filter((bar): bar is Bar => bar !== undefined && bar.t < nowSec);
  const lastBar = seen[seen.length - 1];
  const since = settlePaperTrade(
    {
      tradeDate: asOf,
      entryTs: setup.entryTs ?? nowSec,
      entry,
      stop: plan.stop,
      target: plan.target,
      qty: 1,
    },
    seen,
    chart.gmtoffset,
    spec,
  ).status;
  const outcome = since === "stop" || since === "target" ? since : "live";
  const last = lastBar ? { price: round2(lastBar.c), ts: lastBar.t } : undefined;

  const risk = riskVerdict({
    outcome,
    drift: last ? round2(last.price - entry) : 0,
    sizing,
    plan,
    settings,
    spec,
    nowMinute: nowLocal.minutes,
    lastBarAgeMin: nowLocal.minutes - lastStart,
    verdict: replay.verdict,
  });

  return {
    ...base,
    entry,
    entryTime: setup.entryTime,
    entryTs: setup.entryTs,
    plan,
    replay,
    sizing,
    risk,
    last,
    outcome,
  };
}
