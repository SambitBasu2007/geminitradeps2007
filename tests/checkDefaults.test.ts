import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return { ...actual, serviceClient: () => h.client };
});

const y = vi.hoisted(() => ({ fetchChart: vi.fn() }));
vi.mock("../lib/yahoo.js", () => ({ fetchChart: y.fetchChart }));

const g = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock("../lib/gemini.js", () => ({ generateText: g.generateText }));

const t = vi.hoisted(() => ({ tradeCheck: vi.fn() }));
vi.mock("../lib/tradeCheck.js", () => ({ tradeCheck: t.tradeCheck }));

import handler from "../api/check.js";

const TOKEN = { authorization: "Bearer token-a" };

let state: FakeState;

beforeEach(() => {
  state = makeState({
    users: { "token-a": { id: "user-1", email: "a@example.com" } },
    settings: {
      budget: 80_000,
      max_loss_per_trade: 400,
      max_daily_loss: 1_200,
      max_order: 20_000,
      default_stop: "or-low",
      default_target: 1.5,
      default_replays: 5_000,
      cash_buffer_pct: 25,
      max_position_pct: 60,
      min_reward_risk: 2,
    },
  });
  h.client = makeClient(state);
  vi.stubEnv("CHECK_LIMIT_PER_DAY", "10");
  vi.stubEnv("EXPLAIN_LIMIT_PER_DAY", "5");

  y.fetchChart.mockResolvedValue({
    ok: true,
    data: { symbol: "TCS.NS", gmtoffset: 19_800, bars: [] },
  });
  t.tradeCheck.mockImplementation((input: { chart: { symbol: string } }) => ({
    symbol: input.chart.symbol,
    asOf: "2026-12-10",
    status: "closed",
    reason: "no bars",
    openingRange: null,
  }));
});

describe("saved check defaults", () => {
  it("uses the saved stop, target, replays and personal rules when the request omits them", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS" } }), asRes(res));

    expect(res.statusCode).toBe(200);
    const input = t.tradeCheck.mock.calls[0]![0] as {
      stop: string;
      targetR: number;
      replays: number;
      settings: Record<string, number>;
    };
    expect(input.stop).toBe("or-low");
    expect(input.targetR).toBe(1.5);
    expect(input.replays).toBe(5_000);
    expect(input.settings).toMatchObject({
      cashBufferPct: 25,
      maxPositionPct: 60,
      minRewardRisk: 2,
    });
  });

  it("still rejects an explicit invalid value", async () => {
    const res = makeRes();

    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", stop: "or-high" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Bad stop rule" });
    expect(t.tradeCheck).not.toHaveBeenCalled();
  });
});
