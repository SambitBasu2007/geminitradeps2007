import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chart } from "../shared/types.js";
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

import handler from "../api/check.js";

let state: FakeState;

const TOKEN = { authorization: "Bearer token-a" };

function chartFor(symbol: string): { ok: true; data: Chart } {
  return { ok: true, data: { symbol, gmtoffset: 19_800, bars: [] } };
}

beforeEach(() => {
  state = makeState({ users: { "token-a": { id: "user-1", email: "a@example.com" } } });
  h.client = makeClient(state);
  vi.stubEnv("CHECK_LIMIT_PER_DAY", "2");
  vi.stubEnv("EXPLAIN_LIMIT_PER_DAY", "1");
  y.fetchChart.mockReset();
  y.fetchChart.mockImplementation(async (symbol: string) => chartFor(symbol));
  g.generateText.mockReset();
  g.generateText.mockResolvedValue({ ok: true, data: "ai note" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/check", () => {
  it("requires a signed-in user", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST", body: { symbol: "TCS" } }), asRes(res));

    expect(res.statusCode).toBe(401);
    expect(y.fetchChart).not.toHaveBeenCalled();
  });

  it("rejects a bad symbol", async () => {
    const res = makeRes();

    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "bad symbol!" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Bad symbol" });
  });

  it("rejects a bad stop rule", async () => {
    const res = makeRes();

    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", stop: "or-high" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: "Bad stop rule" });
  });

  it("rejects a bad target and replay count", async () => {
    const target = makeRes();
    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", target: 3 } }),
      asRes(target),
    );
    expect(target.statusCode).toBe(400);

    const replays = makeRes();
    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", replays: 7 } }),
      asRes(replays),
    );
    expect(replays.statusCode).toBe(400);
  });

  it("normalises a plain ticker to .NS and returns the quota", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN, body: { symbol: "tcs" } }), asRes(res));

    expect(res.statusCode).toBe(200);
    const body = res.body as { result: { symbol: string }; aiText: null; quota: { checkLeft: number } };
    expect(body.result.symbol).toBe("TCS.NS");
    expect(state.checks[0]).toMatchObject({ symbol: "TCS.NS", user_id: "user-1", ai_text: null });
    expect(body.quota.checkLeft).toBe(1);
    expect(state.usage).toEqual([{ user_id: "user-1", kind: "check", created_at: expect.any(String) }]);
  });

  it("returns 429 at the daily check limit", async () => {
    state.usage.push(
      { user_id: "user-1", kind: "check", created_at: new Date().toISOString() },
      { user_id: "user-1", kind: "check", created_at: new Date().toISOString() },
    );
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS" } }), asRes(res));

    expect(res.statusCode).toBe(429);
    expect(res.body).toMatchObject({ quota: { checkLeft: 0 } });
    expect(y.fetchChart).not.toHaveBeenCalled();
  });

  it("returns the result without AI when the explain limit is used", async () => {
    state.usage.push({
      user_id: "user-1",
      kind: "explain",
      created_at: new Date().toISOString(),
    });
    const res = makeRes();

    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", explain: true } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ aiText: null, aiError: "daily explain limit reached" });
    expect(g.generateText).not.toHaveBeenCalled();
  });

  it("calls Gemini for an explain and logs both quota kinds", async () => {
    const res = makeRes();

    await handler(
      makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS", explain: true } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ aiText: "ai note", aiError: null });
    const prompt = g.generateText.mock.calls[0]![0] as string;
    expect(prompt).toContain("Explain this single-stock opening-range check");
    expect(state.usage.map((row) => row.kind)).toEqual(["explain", "check"]);
    expect(state.checks[0]?.ai_text).toBe("ai note");
  });

  it("answers 502 when Yahoo fails", async () => {
    y.fetchChart.mockResolvedValue({ ok: false, error: "HTTP 500" });
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS" } }), asRes(res));

    expect(res.statusCode).toBe(502);
  });

  it("never leaks the service key or the Gemini key", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-secret-xyz");
    vi.stubEnv("GEMINI_API_KEY", "gemini-secret-xyz");
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN, body: { symbol: "TCS" } }), asRes(res));

    const text = JSON.stringify(res.body);
    expect(text).not.toContain("service-secret-xyz");
    expect(text).not.toContain("gemini-secret-xyz");
  });

  it("allows POST only", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "GET", headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(405);
  });
});
