import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchChart, fetchSparkMany } from "../lib/yahoo.js";

const body = {
  chart: {
    result: [
      {
        meta: { symbol: "^NSEI", gmtoffset: 19_800 },
        timestamp: [1000, 2000, 3000, 4000],
        indicators: {
          quote: [
            {
              open: [null, 101, 102, 103],
              high: [null, 103, 104, 105],
              low: [null, 99, 100, 101],
              close: [100, null, 102, 103],
              volume: [null, 500, 600, 700],
            },
          ],
        },
      },
    ],
    error: null,
  },
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchChart", () => {
  it("drops null closes and fills null open/high/low/volume", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(body)));

    const result = await fetchChart("^NSEI", { range: "1mo", interval: "1d" });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error);

    expect(result.data.symbol).toBe("^NSEI");
    expect(result.data.gmtoffset).toBe(19_800);
    expect(result.data.bars).toHaveLength(3);
    expect(result.data.bars[0]).toEqual({ t: 1000, o: 100, h: 100, l: 100, c: 100, v: 0 });
    expect(result.data.bars[1]).toEqual({ t: 3000, o: 102, h: 104, l: 100, c: 102, v: 600 });
    expect(result.data.bars[2]!.v).toBe(700);
  });

  describe("fetchSparkMany", () => {
    it("limits requests to 20 symbols and falls back from 1y to 2y", async () => {
      const calls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          const url = new URL(String(input));
          calls.push(url.searchParams.get("range") ?? "");
          if (calls.length === 1) return new Response("unsupported range", { status: 400 });

          const symbols = url.searchParams.get("symbols")!.split(",");
          expect(symbols.length).toBeLessThanOrEqual(20);
          return jsonResponse({
            spark: {
              result: symbols.map((symbol) => ({
                symbol,
                response: [
                  {
                    meta: { gmtoffset: 19_800, regularMarketPrice: 100, regularMarketVolume: 1_000 },
                    timestamp: [1, 2],
                    indicators: { quote: [{ close: [99, 100] }] },
                  },
                ],
              })),
            },
          });
        }),
      );

      const symbols = Array.from({ length: 41 }, (_, i) => `S${i}.NS`);
      const result = await fetchSparkMany(
        symbols,
        { range: "1y", interval: "1d" },
        { concurrency: 1, staggerMs: 0, budgetMs: 10_000 },
      );

      expect(result.series["S40.NS"]).toBeDefined();
      expect(result.missing).toEqual([]);
      expect(result.failed).toEqual([]);
      expect(calls.slice(0, 2)).toEqual(["1y", "2y"]);
      expect(calls).toHaveLength(4);
    });
  });

  it("retries a 429 and succeeds", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return calls === 1 ? new Response("slow down", { status: 429 }) : jsonResponse(body);
      }),
    );

    const result = await fetchChart("^NSEI", { range: "1mo", interval: "1d" });

    expect(calls).toBe(2);
    expect(result.ok).toBe(true);
  });

  it("returns a typed error instead of throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ chart: { result: null, error: { code: "Not Found", description: "No data found" } } }),
      ),
    );

    const result = await fetchChart("NOPE", { range: "1mo", interval: "1d" });

    expect(result).toEqual({ ok: false, error: "No data found" });
  });

  it("does not retry a 404", async () => {
    const mock = vi.fn(async () => new Response("missing", { status: 404 }));
    vi.stubGlobal("fetch", mock);

    const result = await fetchChart("NOPE", { range: "1mo", interval: "1d" });

    expect(result).toEqual({ ok: false, error: "HTTP 404" });
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
