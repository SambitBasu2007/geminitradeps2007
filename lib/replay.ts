import type { Bar, Chart, HistoryReplay, HistoryTrade, MonteCarlo, ReplayResult, StopRule } from "../shared/types.js";
import { BAR_MINUTES, OR_MINUTES, type MarketSpec } from "./config.js";
import { floorTick, roundTick } from "./exit.js";
import { round2 } from "./indicators.js";
import { sessionDates, sessionLength, sessionSlots, type SessionSlots } from "./orb.js";
import { hhmm } from "./time.js";

/** Sessions this close to a full day are used for the replay. */
const NEAR_COMPLETE = 0.9;

/** Small deterministic PRNG; the same seed gives the same replays. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function percentile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

function lastClose(slots: SessionSlots): number | undefined {
  for (let i = slots.length - 1; i >= 0; i--) {
    const bar = slots[i];
    if (bar) return bar.c;
  }
  return undefined;
}

function nearCompleteSessions(
  chart: Chart,
  today: string,
  spec: MarketSpec,
): Array<{ date: string; slots: SessionSlots }> {
  const expected = sessionLength(spec);
  const minimum = Math.ceil(expected * NEAR_COMPLETE);
  const out: Array<{ date: string; slots: SessionSlots }> = [];

  for (const date of sessionDates(chart)) {
    if (date >= today) continue;
    const slots = sessionSlots(chart, date, spec);
    const filled = slots.reduce((n, bar) => (bar ? n + 1 : n), 0);
    if (filled >= minimum) out.push({ date, slots });
  }
  return out;
}

interface ReplayOptions {
  stopRule: StopRule;
  targetR: number;
  entry: number;
  stop: number;
  target: number;
  triggerSlot: number;
  replays: number;
  seed: number;
}

/** History replay over earlier sessions plus a Monte Carlo replay of today's setup. */
export function runReplay(
  chart: Chart,
  today: string,
  spec: MarketSpec,
  opts: ReplayOptions,
): ReplayResult {
  const expected = sessionLength(spec);
  const orCount = Math.floor(OR_MINUTES / BAR_MINUTES);
  const sessions = nearCompleteSessions(chart, today, spec);

  const trades: HistoryTrade[] = [];
  for (const { date, slots } of sessions) {
    const orBars: Bar[] = [];
    for (let i = 0; i < orCount; i++) {
      const bar = slots[i];
      if (bar) orBars.push(bar);
    }
    if (orBars.length < orCount) continue;

    const orHigh = Math.max(...orBars.map((bar) => bar.h));
    const orLow = Math.min(...orBars.map((bar) => bar.l));

    let trigger = -1;
    for (let i = orCount; i < expected; i++) {
      const bar = slots[i];
      if (bar && bar.c > orHigh) {
        trigger = i;
        break;
      }
    }
    if (trigger < 0) continue;

    const bar = slots[trigger]!;
    const entry = round2(bar.c);
    const stop = floorTick(opts.stopRule === "or-mid" ? (orHigh + orLow) / 2 : orLow, spec.tick);
    const risk = round2(entry - stop);
    if (!(risk > 0)) continue;

    const target = roundTick(entry + opts.targetR * risk, spec.tick);
    let outcome: HistoryTrade["outcome"] = "close";
    for (let i = trigger + 1; i < expected; i++) {
      const next = slots[i];
      if (!next) continue;
      if (next.l <= stop) {
        outcome = "stop";
        break;
      }
      if (next.h >= target) {
        outcome = "target";
        break;
      }
    }

    const final = lastClose(slots) ?? entry;
    const R =
      outcome === "target" ? opts.targetR : outcome === "stop" ? -1 : (final - entry) / risk;

    trades.push({
      date,
      time: hhmm(spec.openMin + (trigger + 1) * BAR_MINUTES),
      entry,
      stop,
      target,
      outcome,
      R: round2(R),
    });
  }

  const history: HistoryReplay = {
    sessions: sessions.length,
    triggered: trades.length,
    target: trades.filter((t) => t.outcome === "target").length,
    stop: trades.filter((t) => t.outcome === "stop").length,
    close: trades.filter((t) => t.outcome === "close").length,
    green: trades.filter((t) => t.R > 0).length,
    avgR:
      trades.length > 0
        ? round2(trades.reduce((sum, t) => sum + t.R, 0) / trades.length)
        : null,
    trades,
  };

  // pool[i] holds bar-to-bar simple returns from indexes i-2..i+2 of every past session.
  const pools: number[][] = Array.from({ length: expected }, () => []);
  for (const { slots } of sessions) {
    for (let j = 1; j < expected; j++) {
      const prev = slots[j - 1];
      const current = slots[j];
      if (!prev || !current || !(prev.c > 0)) continue;
      const ret = current.c / prev.c - 1;
      const from = Math.max(0, j - 2);
      const to = Math.min(expected - 1, j + 2);
      for (let k = from; k <= to; k++) pools[k]!.push(ret);
    }
  }

  const rand = mulberry32(opts.seed);
  const risk = opts.entry - opts.stop;
  const outcomes: Array<"target" | "stop" | "close"> = [];
  const closes: number[] = [];

  for (let n = 0; n < opts.replays; n++) {
    let price = opts.entry;
    let hit: "target" | "stop" | null = null;

    for (let i = opts.triggerSlot + 1; i < expected; i++) {
      const pool = pools[i]!;
      const r = pool.length > 0 ? pool[Math.floor(rand() * pool.length)]! : 0;
      price *= 1 + r;
      if (hit === null) {
        if (price <= opts.stop) hit = "stop";
        else if (price >= opts.target) hit = "target";
      }
    }

    closes.push(price);
    outcomes.push(hit ?? "close");
  }

  const count = (o: "target" | "stop" | "close"): number => outcomes.filter((x) => x === o).length;
  const targetCount = count("target");
  const stopCount = count("stop");
  const neitherCount = count("close");
  const greenCount = closes.filter((price) => price > opts.entry).length;
  const sorted = [...closes].sort((a, b) => a - b);
  const rSum = outcomes.reduce((sum, o, i) => {
    if (o === "target") return sum + opts.targetR;
    if (o === "stop") return sum - 1;
    return sum + (closes[i]! - opts.entry) / risk;
  }, 0);

  const monteCarlo: MonteCarlo = {
    replays: opts.replays,
    seed: opts.seed,
    pTarget: round4(targetCount / opts.replays),
    pStop: round4(stopCount / opts.replays),
    pNeither: round4(neitherCount / opts.replays),
    pGreen: round4(greenCount / opts.replays),
    medianClose: round2(percentile(sorted, 0.5)),
    p5Close: round2(percentile(sorted, 0.05)),
    p95Close: round2(percentile(sorted, 0.95)),
    avgR: round2(rSum / opts.replays),
  };

  const decided = targetCount + stopCount;
  const pNeither = neitherCount / opts.replays;

  let verdict: string;
  if (decided === 0) {
    verdict = "No decisive replays";
  } else {
    const diff = targetCount / decided - 1 / (1 + opts.targetR);
    if (diff <= -0.15) verdict = "Strongly toward the stop";
    else if (diff < -0.05) verdict = "Leans toward the stop";
    else if (diff <= 0.05) verdict = "Close to a coin flip";
    else if (diff < 0.15) verdict = "Leans toward the target";
    else verdict = "Strongly toward the target";
  }

  const note =
    `${(pNeither * 100).toFixed(1)}% of the replays hit neither level. ` +
    "A simulation from this stock's own recent sessions. It is not a prediction.";

  return { history, monteCarlo, verdict, note };
}

function round4(x: number): number {
  return Math.round(x * 10_000) / 10_000;
}
