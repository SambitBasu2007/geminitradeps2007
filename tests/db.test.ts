import { afterEach, describe, expect, it, vi } from "vitest";
import { NIFTY50 } from "../lib/config.js";
import { ConfigError, loadWatchlist, serviceClient } from "../lib/db.js";
import { makeClient, makeState } from "./helpers/fakeSupabase.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadWatchlist", () => {
  it("returns the rows in order", async () => {
    const client = makeClient(makeState({ watchlist: ["A.NS", "B.NS"] }));

    await expect(loadWatchlist(client)).resolves.toEqual(["A.NS", "B.NS"]);
  });

  it("falls back to the built-in Nifty 50 on an error or empty table", async () => {
    const failed = makeClient(makeState({ failWatchlist: true }));
    await expect(loadWatchlist(failed)).resolves.toEqual([...NIFTY50]);

    const empty = makeClient(makeState({ watchlist: [] }));
    await expect(loadWatchlist(empty)).resolves.toEqual([...NIFTY50]);
  });

  it("never returns more than 60 symbols", async () => {
    const many = Array.from({ length: 70 }, (_, i) => `S${i}.NS`);
    const client = makeClient(makeState({ watchlist: many }));

    const result = await loadWatchlist(client);

    expect(result).toHaveLength(60);
    expect(result[0]).toBe("S0.NS");
  });
});

describe("serviceClient", () => {
  it("raises a clear configuration error when the variables are missing", () => {
    vi.stubEnv("SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");

    expect(() => serviceClient()).toThrow(ConfigError);
    expect(() => serviceClient()).toThrow("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  });
});
