import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAppSettingsCache, clearUniverseSettingsCache } from "../lib/appSettings.js";
import { makeClient, makeState, type FakeState } from "./helpers/fakeSupabase.js";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const h = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/db.js")>();
  return { ...actual, serviceClient: () => h.client };
});

import handler from "../api/admin-settings.js";

const OWNER = { authorization: "Bearer token-owner" };
const OTHER = { authorization: "Bearer token-other" };
const BODY = {
  aiEnabled: false,
  retentionDays: 30,
  topN: 7,
  nextN: 20,
  minScoreHighlight: 70,
  explainLimitPerDay: 3,
};

let state: FakeState;

beforeEach(() => {
  clearAppSettingsCache();
  clearUniverseSettingsCache();
  state = makeState({
    users: {
      "token-owner": { id: "user-1", email: "owner@example.com" },
      "token-other": { id: "user-2", email: "other@example.com" },
    },
    appSettings: {
      ai_enabled: true,
      retention_days: 14,
      top_n: 5,
      next_n: 15,
      min_score_highlight: 60,
      explain_limit_per_day: 5,
    },
  });
  h.client = makeClient(state);
  vi.stubEnv("ADMIN_EMAILS", "owner@example.com");
});

afterEach(() => {
  clearAppSettingsCache();
  clearUniverseSettingsCache();
  vi.unstubAllEnvs();
});

describe("/api/admin-settings", () => {
  it("requires a signed-in user", async () => {
    const res = makeRes();
    await handler(makeReq(), asRes(res));
    expect(res.statusCode).toBe(401);
  });

  it("refuses an account that is not on the owner list", async () => {
    const res = makeRes();
    await handler(makeReq({ headers: OTHER }), asRes(res));
    expect(res.statusCode).toBe(403);
  });

  it("returns the current settings to the owner", async () => {
    const res = makeRes();
    await handler(makeReq({ headers: OWNER }), asRes(res));

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      settings: { aiEnabled: true, retentionDays: 14, topN: 5 },
    });
  });

  it("saves a valid body and clears the cache", async () => {
    const res = makeRes();
    await handler(
      makeReq({ method: "PUT", headers: OWNER, body: JSON.stringify(BODY) }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ settings: BODY });
    expect(state.appSettings).toMatchObject({ ai_enabled: false, top_n: 7 });

    const next = makeRes();
    await handler(makeReq({ headers: OWNER }), asRes(next));
    expect(next.body).toMatchObject({ settings: BODY });
  });

  it("rejects an out-of-range body without writing", async () => {
    const res = makeRes();
    await handler(
      makeReq({
        method: "PUT",
        headers: OWNER,
        body: JSON.stringify({ ...BODY, topN: 99 }),
      }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(state.appSettings).toMatchObject({ top_n: 5 });
  });

  it("saves validated Nifty 500 owner settings", async () => {
    const res = makeRes();
    await handler(
      makeReq({
        method: "PUT",
        headers: OWNER,
        body: JSON.stringify({
          ...BODY,
          nifty500Enabled: false,
          nifty500Candidates: 120,
          nifty500MinTradedValue: 75_000_000,
        }),
      }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      universe: {
        nifty500Enabled: false,
        nifty500Candidates: 120,
        nifty500MinTradedValue: 75_000_000,
      },
    });
    expect(state.appSettings).toMatchObject({
      nifty500_enabled: false,
      nifty500_candidates: 120,
      nifty500_min_traded_value: 75_000_000,
    });
  });

  it("rejects invalid Nifty 500 settings without writing", async () => {
    const res = makeRes();
    await handler(
      makeReq({
        method: "PUT",
        headers: OWNER,
        body: JSON.stringify({ ...BODY, nifty500Candidates: 39 }),
      }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(state.appSettings).not.toHaveProperty("nifty500_candidates");
  });

  it("rejects unsafe integer traded-value settings", async () => {
    const res = makeRes();
    await handler(
      makeReq({
        method: "PUT",
        headers: OWNER,
        body: JSON.stringify({ ...BODY, nifty500MinTradedValue: Number.MAX_SAFE_INTEGER + 1 }),
      }),
      asRes(res),
    );

    expect(res.statusCode).toBe(400);
    expect(state.appSettings).not.toHaveProperty("nifty500_min_traded_value");
  });

  it("allows GET and PUT only", async () => {
    const res = makeRes();
    await handler(makeReq({ method: "POST", headers: OWNER }), asRes(res));
    expect(res.statusCode).toBe(405);
  });
});
