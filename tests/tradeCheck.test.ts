import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Chart, TradeSettings } from "../shared/types.js";
import { US_TEST } from "../lib/config.js";
import { tradeCheck } from "../lib/tradeCheck.js";
import { fetchChart } from "../lib/yahoo.js";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "fixtures");

const settings: TradeSettings = {
  budget: 100_000,
  maxLossPerTrade: 1_000,
  maxDailyLoss: 3_000,
  maxOrder: 60_000,
};

/** 2026-10-19 10:15 in the chart's local time (US Eastern, UTC-4). */
const NOW = Date.UTC(2026, 9, 19, 14, 15);

async function loadChart(file: string, symbol: string): Promise<Chart> {
  const raw = readFileSync(join(fixtures, file));
  const body = file.endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");

  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status: 200 })));

  try {
    const result = await fetchChart(symbol, { range: "60d", interval: "5m" });
    if (!result.ok) throw new Error(result.error);
    return result.data;
  } finally {
    vi.unstubAllGlobals();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("tradeCheck on the TSLA 1-day fixture", () => {
  it("finds the opening range, the 10:10 trigger and the exit plan", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const check = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings });

    expect(check.status).toBe("triggered");
    expect(check.openingRange).toEqual({ high: 362.18, low: 354.47, bars: 3, complete: true });
    expect(check.entry).toBe(364.18);
    expect(check.entryTime).toBe("10:15");
    expect(check.reason).toBe("the 10:10 bar closed above the range high");

    expect(check.plan).toEqual({
      stop: 358.32,
      riskPerShare: 5.86,
      target: 375.9,
      targetR: 2,
      stopRule: "or-mid",
      flatBy: "15:55",
    });
  });

  it("sizes 164 shares by max order and passes risk", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const check = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings });

    expect(check.sizing!.limits).toEqual([
      { name: "max loss", shares: 170 },
      { name: "position cap", shares: 205 },
      { name: "max order", shares: 164 },
      { name: "cash", shares: 247 },
    ]);
    expect(check.sizing!.qty).toBe(164);
    expect(check.sizing!.boundBy).toBe("max order");
    expect(check.sizing!.cost).toBe(59_725.52);
    expect(check.sizing!.maxLoss).toBe(961.04);
    expect(check.sizing!.refusal).toBeNull();
    expect(check.risk!.pass).toBe(true);
    expect(check.risk!.blocks).toEqual([]);
    expect(check.risk!.warnings).toContain("max daily loss is shown but not enforced in this version");
  });

  it("is waiting while the opening range is still forming", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const check = tradeCheck({
      chart,
      nowMs: Date.UTC(2026, 9, 19, 13, 40),
      spec: US_TEST,
      settings,
    });

    expect(check.status).toBe("waiting");
    expect(check.reason).toBe("opening range not complete");
    expect(check.plan).toBeUndefined();
  });

  it("gives identical replays for the same seed", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const a = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings });
    const b = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings });

    expect(a.replay!.monteCarlo).toEqual(b.replay!.monteCarlo);
    expect(a.replay!.history).toEqual(b.replay!.history);
  });

  it("puts the or-low stop below the or-mid stop", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const mid = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings, stop: "or-mid" });
    const low = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings, stop: "or-low" });

    expect(low.plan!.stop).toBe(354.47);
    expect(low.plan!.stop).toBeLessThan(mid.plan!.stop);
    expect(low.plan!.riskPerShare).toBe(9.71);
    expect(low.plan!.target).toBe(383.6);
  });

  it("rounds the plan to a 0.05 tick", async () => {
    const chart = await loadChart("TSLA-2026-10-19-5m.json", "TSLA");
    const spec = { ...US_TEST, tick: 0.05 };
    const check = tradeCheck({ chart, nowMs: NOW, spec, settings });

    expect(Math.abs(check.plan!.stop / 0.05 - Math.round(check.plan!.stop / 0.05))).toBeLessThan(1e-9);
    expect(Math.abs(check.plan!.target / 0.05 - Math.round(check.plan!.target / 0.05))).toBeLessThan(1e-9);
    expect(check.plan!.stop).toBe(358.3);
    expect(check.plan!.target).toBe(375.95);
  });
});

describe("tradeCheck history on the 60-day fixture", () => {
  it("keeps the Monte Carlo probabilities consistent", async () => {
    const chart = await loadChart("TSLA-60d5m.json.gz", "TSLA");
    const mc = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings }).replay!.monteCarlo;

    expect(mc.pTarget + mc.pStop + mc.pNeither).toBeCloseTo(1, 6);
    expect(mc.pStop).toBeGreaterThan(mc.pTarget);
    expect(mc.pNeither).toBeGreaterThan(0.5);
    expect(mc.pNeither).toBeLessThan(0.85);
  });

  it("replays about 59 sessions and triggers on 25-40 of them", async () => {
    const chart = await loadChart("TSLA-60d5m.json.gz", "TSLA");
    const check = tradeCheck({ chart, nowMs: NOW, spec: US_TEST, settings });
    const history = check.replay!.history;

    expect(history.sessions).toBeGreaterThanOrEqual(55);
    expect(history.sessions).toBeLessThanOrEqual(60);
    expect(history.triggered).toBeGreaterThanOrEqual(25);
    expect(history.triggered).toBeLessThanOrEqual(40);
    expect(history.target + history.stop + history.close).toBe(history.triggered);
  });
});
