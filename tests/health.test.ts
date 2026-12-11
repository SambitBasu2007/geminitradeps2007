import { afterEach, describe, expect, it, vi } from "vitest";
import { asRes, makeReq, makeRes } from "./helpers/http.js";

import handler from "../api/health.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("answers ok without a session or a secret", () => {
    const res = makeRes();

    handler(makeReq(), asRes(res));

    expect(res.statusCode).toBe(200);
    expect(res.headers["Cache-Control"]).toBe("no-store");
    const body = res.body as { ok: boolean; time: string };
    expect(body.ok).toBe(true);
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
  });

  it("allows GET only", () => {
    const res = makeRes();

    handler(makeReq({ method: "POST" }), asRes(res));

    expect(res.statusCode).toBe(405);
    expect(res.body).toEqual({ error: "Method not allowed" });
  });
});
