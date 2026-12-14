import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return { ...actual, serviceClient: () => h.client };
});

import handler from "../api/status.js";
import { clearAppSettingsCache } from "../lib/appSettings.js";

const TOKEN = { authorization: "Bearer token-a" };

let state: FakeState;

beforeEach(() => {
  clearAppSettingsCache();
  state = makeState({ users: { "token-a": { id: "user-1", email: "a@example.com" } } });
  h.client = makeClient(state);
  vi.stubEnv("RETENTION_DAYS", "");
  vi.stubEnv("CHECK_LIMIT_PER_DAY", "");
  vi.stubEnv("EXPLAIN_LIMIT_PER_DAY", "");
  vi.stubEnv("RESCAN_LIMIT_PER_DAY", "");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GEMINI_MODEL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/status", () => {
  it("requires a signed-in user", async () => {
    const res = makeRes();

    await handler(makeReq(), asRes(res));

    expect(res.statusCode).toBe(401);
  });

  it("returns the latest headers, configuration flags and limits", async () => {
    state.reports.push(
      { run_date: "2026-12-09", kind: "morning", status: "ok", created_at: "2026-12-09T02:00:00Z" },
      { run_date: "2026-12-10", kind: "morning", universe: "nifty50", status: "partial", created_at: "2026-12-10T02:00:00Z" },
      { run_date: "2026-12-09", kind: "evening", status: "ok", created_at: "2026-12-09T12:00:00Z" },
      { run_date: "2026-12-11", kind: "morning", universe: "nifty500", status: "ok", created_at: "2026-12-11T02:00:00Z" },
      { run_date: "2026-12-11", kind: "evening", universe: "nifty500", status: "partial", created_at: "2026-12-11T12:00:00Z" },
    );
    const res = makeRes();

    await handler(makeReq({ headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(200);
    expect(res.headers["Cache-Control"]).toBe("no-store");
    expect(res.body).toMatchObject({
      morning: { run_date: "2026-12-10", status: "partial" },
      evening: { run_date: "2026-12-09", status: "ok" },
      morning500: { run_date: "2026-12-11", status: "ok" },
      evening500: { run_date: "2026-12-11", status: "partial" },
      holidaysConfigured: false,
      geminiConfigured: false,
      retentionDays: 14,
      limits: { check: 30, explain: 5, rescan: 10 },
      remaining: { check: 30, explain: 5, rescan: 10 },
    });
  });

  it("reports the loaded symbol count per universe", async () => {
    state.watchlist = ["AAA.NS", "BBB.NS"];
    const res = makeRes();

    await handler(makeReq({ headers: TOKEN }), asRes(res));

    expect(res.body).toMatchObject({ listCounts: { nifty50: 2, nifty500: 0 } });
  });

  it("uses at most three database queries", async () => {
    const base = makeClient(state);
    let queries = 0;
    h.client = {
      ...base,
      from: (table: string) => {
        queries++;
        return base.from(table);
      },
    };

    // The app settings row lives on the 60-second server cache, so the count
    // below is the steady state: report headers, usage and list counts.
    await handler(makeReq({ headers: TOKEN }), asRes(makeRes()));
    queries = 0;

    await handler(makeReq({ headers: TOKEN }), asRes(makeRes()));

    expect(queries).toBeLessThanOrEqual(3);
  });

  it("subtracts today's usage from the remaining limits", async () => {
    const now = new Date().toISOString();
    state.usage.push(
      { user_id: "user-1", kind: "check", created_at: now },
      { user_id: "user-1", kind: "check", created_at: now },
      { user_id: "user-1", kind: "rescan", created_at: now },
    );
    const res = makeRes();

    await handler(makeReq({ headers: TOKEN }), asRes(res));

    expect(res.body).toMatchObject({
      remaining: { check: 28, explain: 5, rescan: 9 },
    });
  });

  it("reports Gemini as configured without exposing the values", async () => {
    vi.stubEnv("GEMINI_API_KEY", "a-secret-key");
    vi.stubEnv("GEMINI_MODEL", "a-model");
    const res = makeRes();

    await handler(makeReq({ headers: TOKEN }), asRes(res));

    expect(res.body).toMatchObject({ geminiConfigured: true });
    const text = JSON.stringify(res.body);
    expect(text).not.toContain("a-secret-key");
    expect(text).not.toContain("a-model");
  });

  it("clamps the retention window to 3-60 days", async () => {
    vi.stubEnv("RETENTION_DAYS", "1");
    const low = makeRes();
    await handler(makeReq({ headers: TOKEN }), asRes(low));
    expect(low.body).toMatchObject({ retentionDays: 3 });

    vi.stubEnv("RETENTION_DAYS", "999");
    clearAppSettingsCache();
    const high = makeRes();
    await handler(makeReq({ headers: TOKEN }), asRes(high));
    expect(high.body).toMatchObject({ retentionDays: 60 });
  });

  it("allows GET only", async () => {
    const res = makeRes();

    await handler(makeReq({ method: "POST", headers: TOKEN }), asRes(res));

    expect(res.statusCode).toBe(405);
  });
});
