import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const r = vi.hoisted(() => ({ runReport: vi.fn() }));
vi.mock("../lib/runReport.js", () => ({ runReport: r.runReport }));

import morning from "../api/cron/morning.js";
import evening from "../api/cron/evening.js";
import morning500 from "../api/cron/morning-500.js";
import evening500 from "../api/cron/evening-500.js";

const SUMMARY = {
  kind: "morning",
  runDate: "2026-12-10",
  status: "ok",
  scanned: 50,
  unavailable: 0,
  aiOk: true,
};

beforeEach(() => {
  r.runReport.mockReset();
  r.runReport.mockResolvedValue(SUMMARY);
  vi.stubEnv("CRON_SECRET", "right-secret");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("cron routes", () => {
  it("rejects a missing secret", async () => {
    const res = makeRes();

    await morning(makeReq({ headers: {} }), asRes(res));

    expect(res.statusCode).toBe(401);
    expect(r.runReport).not.toHaveBeenCalled();
  });

  it("rejects a wrong secret and ignores force", async () => {
    const res = makeRes();

    await morning(
      makeReq({ headers: { authorization: "Bearer wrong-secret" }, query: { force: "1" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(401);
    expect(r.runReport).not.toHaveBeenCalled();
  });

  it("rejects a secret that is only a prefix", async () => {
    const res = makeRes();

    await morning(makeReq({ headers: { authorization: "Bearer right-secre" } }), asRes(res));

    expect(res.statusCode).toBe(401);
    expect(r.runReport).not.toHaveBeenCalled();
  });

  it("runs the morning report with force after the secret check", async () => {
    const res = makeRes();

    await morning(
      makeReq({ headers: { authorization: "Bearer right-secret" }, query: { force: "1" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(SUMMARY);
    expect(res.headers["Cache-Control"]).toBe("no-store");
    expect(r.runReport).toHaveBeenCalledWith("morning", { force: true, now: expect.any(Number) });
  });

  it("runs the evening report without force by default", async () => {
    const res = makeRes();

    await evening(makeReq({ headers: { authorization: "Bearer right-secret" } }), asRes(res));

    expect(res.statusCode).toBe(200);
    expect(r.runReport).toHaveBeenCalledWith("evening", { force: false, now: expect.any(Number) });
  });

  it("protects and dispatches both Nifty 500 cron routes", async () => {
    for (const route of [morning500, evening500]) {
      for (const authorization of [undefined, "Bearer wrong-secret"]) {
        const headers: Record<string, string> = authorization ? { authorization } : {};
        const res = makeRes();
        await route(makeReq({ headers, query: { force: "1" } }), asRes(res));
        expect(res.statusCode).toBe(401);
      }
    }
    expect(r.runReport).not.toHaveBeenCalled();

    await morning500(
      makeReq({ headers: { authorization: "Bearer right-secret" } }),
      asRes(makeRes()),
    );
    expect(r.runReport).toHaveBeenCalledWith("morning", {
      force: false,
      now: expect.any(Number),
      universe: "nifty500",
    });
  });

  it("reports the universe and the scan counts in the response", async () => {
    r.runReport.mockResolvedValue({
      kind: "morning",
      runDate: "2026-12-10",
      universe: "nifty500",
      status: "ok",
      symbols: 500,
      scanned: 487,
      candidates: 100,
      unavailable: 13,
      aiOk: true,
    });
    const res = makeRes();

    await morning500(
      makeReq({ headers: { authorization: "Bearer right-secret" } }),
      asRes(res),
    );

    expect(res.body).toMatchObject({
      universe: "nifty500",
      symbols: 500,
      scanned: 487,
      candidates: 100,
      status: "ok",
    });
  });

  it("runs the optional Nifty 500 fallback only with at least 150 seconds left", async () => {
    vi.stubEnv("RUN_500_WITH_50", "true");
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(1_000).mockReturnValueOnce(1_000).mockReturnValue(1_000);
    await morning(
      makeReq({ headers: { authorization: "Bearer right-secret" } }),
      asRes(makeRes()),
    );
    expect(r.runReport).toHaveBeenNthCalledWith(2, "morning", {
      force: false,
      now: 1_000,
      universe: "nifty500",
    });

    r.runReport.mockClear();
    now.mockReturnValueOnce(1_000).mockReturnValueOnce(1_000).mockReturnValue(151_000);
    await evening(
      makeReq({ headers: { authorization: "Bearer right-secret" } }),
      asRes(makeRes()),
    );
    expect(r.runReport).toHaveBeenCalledTimes(1);
  });

  it("keeps the Nifty 50 response successful if its optional fallback fails", async () => {
    vi.stubEnv("RUN_500_WITH_50", "true");
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    r.runReport.mockResolvedValueOnce(SUMMARY).mockRejectedValueOnce(new Error("fallback failed"));
    const res = makeRes();

    await morning(
      makeReq({ headers: { authorization: "Bearer right-secret" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(SUMMARY);
    expect(r.runReport).toHaveBeenCalledTimes(2);
  });

  it("allows GET only", async () => {
    const res = makeRes();

    await morning(
      makeReq({ method: "POST", headers: { authorization: "Bearer right-secret" } }),
      asRes(res),
    );

    expect(res.statusCode).toBe(405);
    expect(r.runReport).not.toHaveBeenCalled();
  });
});
