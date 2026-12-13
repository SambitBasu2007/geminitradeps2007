import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chartResult } from "./helpers/charts.js";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return { ...actual, serviceClient: () => h.client };
});

const y = vi.hoisted(() => ({ fetchMany: vi.fn(), fetchSparkMany: vi.fn() }));
vi.mock("../lib/yahoo.js", () => ({
  fetchMany: y.fetchMany,
  fetchSparkMany: y.fetchSparkMany,
}));

import handler, { clearRescanCache } from "../api/rescan.js";

const TOKEN = { authorization: "Bearer token-a" };
const DATE = "2026-12-10";

let state: FakeState;

beforeEach(() => {
  clearRescanCache();
  state = makeState({
    watchlist: ["AAA.NS", "BBB.NS"],
    users: { "token-a": { id: "user-1", email: "a@example.com" } },
  });
  h.client = makeClient(state);
  vi.stubEnv("RESCAN_LIMIT_PER_DAY", "2");
  y.fetchMany.mockReset();
  y.fetchSparkMany.mockReset();
  y.fetchMany.mockImplementation(async (symbols: string[]) =>
    symbols.map((symbol, i) => chartResult(symbol, 100 + i, DATE)),
  );
  y.fetchSparkMany.mockImplementation(async (symbols: string[]) => ({
    series: Object.fromEntries(
      symbols.map((symbol) => [
        symbol,
        {
          symbol,
          gmtoffset: 19_800,
          t: [1, 2, 3],
          c: [98, 99, 100],
          regularMarketPrice: 100,
          regularMarketVolume: 1_000_000,
        },
      ]),
    ),
    missing: [],
    failed: [],
    timedOut: false,
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/rescan", () => {
  it("requires a signed-in user", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST" }), asRes(res));

    expect(res.statusCode).toBe(401);
    expect(y.fetchMany).not.toHaveBeenCalled();
  });

  it("ranks the watchlist and uses one quota", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(200);
    const body = res.body as { ranking: { all: unknown[] }; cached: boolean; quota: { rescanLeft: number } };
    expect(body.ranking.all).toHaveLength(2);
    expect(body.cached).toBe(false);
    expect(body.quota.rescanLeft).toBe(1);
    expect(state.usage).toHaveLength(1);
  });

  it("serves the 10-minute cache without using quota", async () => {
    await handler(makeReq({ method: "POST", headers: TOKEN }), asRes(makeRes()));

    state.usage.push({
      user_id: "user-1",
      kind: "rescan",
      created_at: new Date().toISOString(),
    });
    state.usage.push({
      user_id: "user-1",
      kind: "rescan",
      created_at: new Date().toISOString(),
    });

    const res = makeRes();
    await handler(makeReq({ method: "POST", headers: TOKEN }), asRes(res));

    const body = res.body as { cached: boolean; quota: { rescanLeft: number } };
    expect(res.statusCode).toBe(200);
    expect(body.cached).toBe(true);
    expect(body.quota.rescanLeft).toBe(0);
    expect(state.usage).toHaveLength(3);
    expect(y.fetchMany).toHaveBeenCalledTimes(1);
  });

  it("returns 429 at the daily rescan limit", async () => {
    state.usage.push(
      { user_id: "user-1", kind: "rescan", created_at: new Date().toISOString() },
      { user_id: "user-1", kind: "rescan", created_at: new Date().toISOString() },
    );
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(429);
    expect(res.body).toMatchObject({ quota: { rescanLeft: 0 } });
    expect(y.fetchMany).not.toHaveBeenCalled();
  });

  it("rejects malformed or invalid universe bodies", async () => {
    for (const body of ["{", JSON.stringify({ universe: "nifty100" }), "null"]) {
      const res = makeRes();
      await handler(makeReq({ method: "POST", headers: TOKEN, body }), asRes(res));
      expect(res.statusCode).toBe(400);
    }
    expect(y.fetchMany).not.toHaveBeenCalled();
  });

  it("charges three usage rows for a successful Nifty 500 rescan", async () => {
    vi.stubEnv("RESCAN_LIMIT_PER_DAY", "10");
    const res = makeRes();
    await handler(
      makeReq({
        method: "POST",
        headers: TOKEN,
        body: JSON.stringify({ universe: "nifty500" }),
      }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ universe: "nifty500", ranking: { universe: "nifty500" } });
    expect(state.usage).toHaveLength(3);
  });

  it("allows POST only", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "GET", headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(405);
  });
});
