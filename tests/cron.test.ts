import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

const r = vi.hoisted(() => ({ runReport: vi.fn() }));
vi.mock("../lib/runReport.js", () => ({ runReport: r.runReport }));

import morning from "../api/cron/morning.js";
import evening from "../api/cron/evening.js";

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
