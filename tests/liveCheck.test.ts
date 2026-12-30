import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bar, Chart, TradeCheckResult, TradeSettings } from "../shared/types.js";
import { IN } from "../lib/config.js";
import { computeStock } from "../lib/indicators.js";
import { tradeCheck } from "../lib/tradeCheck.js";
import { makeClient, makeState, type FakeState, type PaperRow } from "./helpers/fakeSupabase.js";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return { ...actual, serviceClient: () => h.client };
});
const y = vi.hoisted(() => ({ fetchChart: vi.fn() }));
vi.mock("../lib/yahoo.js", () => ({ fetchChart: y.fetchChart }));

import checkHandler from "../api/check.js";
import paperHandler from "../api/paper.js";

const settings: TradeSettings = {
  budget: 100_000,
  maxLossPerTrade: 500,
  maxDailyLoss: 1_500,
  maxOrder: 80_000,
};
const TOKEN = { authorization: "Bearer token-a" };
/** Monday 14 December 2026, 11:00 IST. */
const NOW = Date.parse("2026-12-14T11:00:00+05:30");

function session(date: string, close: (slot: number) => number, until = Infinity): Bar[] {
  const open = Date.parse(`${date}T09:15:00+05:30`) / 1000;
  return Array.from({ length: 75 }, (_, i) => {
    const c = close(i);
    return { t: open + i * 300, o: c, h: c + 0.1, l: c - 0.1, c, v: 1_000 };
  }).filter((bar) => bar.t < until);
}

/** Breaks out to 101 at 09:35, then trades at `after` from 10:00. */
function chart(after: number): Chart {
  return {
    symbol: "TCS.NS",
    gmtoffset: 19_800,
    bars: [
      ...session("2026-12-10", (i) => 100 + Math.sin(i)),
      ...session("2026-12-11", (i) => 100 + Math.cos(i)),
      ...session("2026-12-14", (i) => (i < 3 ? 100 : i < 9 ? 101 : after), NOW / 1000),
    ],
  };
}

function check(after: number): TradeCheckResult {
  return tradeCheck({ chart: chart(after), nowMs: NOW, spec: IN, settings, replays: 1_000 });
}

describe("a check long after the breakout", () => {
  it("passes while neither level is touched and reports the latest price", () => {
    const result = check(101.2);
    expect(result.outcome).toBe("live");
    expect(result.last?.price).toBe(101.2);
    expect(result.risk?.pass).toBe(true);
  });

  it("blocks once the stop was touched", () => {
    const result = check(95);
    expect(result.outcome).toBe("stop");
    expect(result.risk?.pass).toBe(false);
    expect(result.risk?.blocks.join()).toContain("stop was already touched");
  });

  it("blocks once the target was touched", () => {
    const result = check(110);
    expect(result.outcome).toBe("target");
    expect(result.risk?.pass).toBe(false);
  });

  it("blocks when the price has run too far above the entry", () => {
    const result = check(101.7);
    expect(result.outcome).toBe("live");
    expect(result.risk?.blocks.join()).toContain("above the entry");
  });
});

describe("volume during a live rescan", () => {
  const daily: Bar[] = Array.from({ length: 8 }, (_, i) => ({
    t: Date.parse(`2026-12-${String(7 + i).padStart(2, "0")}T09:15:00+05:30`) / 1000,
    o: 100, h: 101, l: 99, c: 100,
    v: i === 7 ? 100 : i === 6 ? 2_000 : 1_000,
  }));

  it("uses the last full session while today is still trading", () => {
    expect(computeStock(daily, 19_800, NOW)?.volX).toBe(2);
  });

  it("uses today once the market has closed, and by default", () => {
    const evening = Date.parse("2026-12-14T16:30:00+05:30");
    expect(computeStock(daily, 19_800, evening)?.volX).toBe(0.1);
    expect(computeStock(daily)?.volX).toBe(0.1);
  });
});

describe("POST /api/paper", () => {
  let state: FakeState;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    state = makeState({ users: { "token-a": { id: "user-1", email: "a@example.com" } } });
    h.client = makeClient(state);
    y.fetchChart.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  async function log(result: TradeCheckResult, ageMin = 0) {
    state.checks.push({
      id: "c1",
      user_id: "user-1",
      symbol: "TCS.NS",
      result,
      ai_text: null,
      created_at: new Date(NOW - ageMin * 60_000).toISOString(),
    });
    const res = makeRes();
    await paperHandler(
      makeReq({ method: "POST", headers: TOKEN, body: { checkId: "c1" } }),
      asRes(res),
    );
    return res;
  }

  function openTrade(symbol: string, qty = 100): PaperRow {
    return {
      id: `p-${symbol}`, user_id: "user-1", check_id: null, symbol, trade_date: "2026-12-14",
      entry_ts: "2026-12-14T09:40:00+05:30", entry: 101, stop: 100, target: 103, qty,
      status: "open", exit_price: null, pnl: null, created_at: "", settled_at: null,
    };
  }

  it("fills at the price seen by the check without raising the money at risk", async () => {
    const result = check(101.2);
    const res = await log(result);
    expect(res.statusCode).toBe(201);
    const trade = state.paperTrades[0]!;
    expect(trade.entry).toBe(101.2);
    const approved = result.sizing!.qty * result.plan!.riskPerShare;
    expect(trade.qty * (trade.entry - trade.stop)).toBeLessThanOrEqual(approved + 1e-6);
  });

  it("refuses a blocked check, an old check and a repeat of the same stock", async () => {
    expect((await log(check(95))).statusCode).toBe(400);
    state.checks = [];
    expect((await log(check(101.2), 11)).statusCode).toBe(400);
    state.checks = [];
    state.paperTrades = [openTrade("TCS.NS")];
    expect((await log(check(101.2))).statusCode).toBe(409);
  });

  it("counts an open trade whose stop was touched towards the daily limit", async () => {
    state.paperTrades = [openTrade("INFY.NS", 200)];
    y.fetchChart.mockResolvedValue({ ok: true, data: chart(95) });
    const res = await log(check(101.2));
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: "The daily paper loss limit is reached" });
  });

  it("does not guess when an open trade cannot be priced", async () => {
    state.paperTrades = [openTrade("INFY.NS")];
    y.fetchChart.mockResolvedValue({ ok: false, error: "timeout" });
    expect((await log(check(101.2))).statusCode).toBe(502);
  });

  it("names a symbol Yahoo does not know", async () => {
    y.fetchChart.mockResolvedValue({ ok: false, error: "HTTP 404" });
    const res = makeRes();
    await checkHandler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCSS" } }),
      asRes(res),
    );
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ error: "No stock found for TCSS.NS. Check the spelling." });
  });
});
