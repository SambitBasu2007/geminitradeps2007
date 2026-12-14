import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Universe } from "../shared/types.js";
import { DEFAULT_UNIVERSE, NIFTY50, UNIVERSES } from "./config.js";
import { NIFTY500 } from "./nifty500List.js";

/** A missing server configuration, reported to the client as a 500 without details. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/**
 * Server-side Supabase client. Uses the service role key, so it must never be
 * imported into the browser bundle; only `api/` and `lib/` server helpers do.
 */
export function serviceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new ConfigError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Watchlist symbols for one universe, in display order. Falls back to the
 * built-in list (Nifty 50 or the generated Nifty 500) when the table is empty
 * or the query fails, and never returns more than the universe cap.
 */
export async function loadWatchlist(
  client: SupabaseClient,
  universe: Universe = DEFAULT_UNIVERSE,
  fallback?: readonly string[],
): Promise<string[]> {
  const spec = UNIVERSES[universe];
  const builtIn =
    fallback ?? (universe === "nifty500" ? NIFTY500 : NIFTY50);

  const { data, error } = await client
    .from("watchlist")
    .select("symbol")
    .eq("universe", universe)
    .order("position", { ascending: true })
    .limit(spec.maxSymbols);

  if (error) console.error(error.message);
  if (error || !data || data.length === 0) return [...builtIn].slice(0, spec.maxSymbols);

  const symbols = data
    .map((row) => (row as { symbol?: unknown }).symbol)
    .filter((symbol): symbol is string => typeof symbol === "string")
    .slice(0, spec.maxSymbols);
  if (symbols.length === 0) return [...builtIn].slice(0, spec.maxSymbols);

  // An earlier seed copied the Nifty 50 list into the Nifty 500 rows. Use the
  // generated list instead of scanning 50 stocks under a "Nifty 500" label.
  if (universe === "nifty500" && symbols.every((symbol) => NIFTY50.includes(symbol))) {
    console.error("The Nifty 500 watchlist holds the Nifty 50 list; using the built-in list.");
    return [...builtIn].slice(0, spec.maxSymbols);
  }

  return symbols;
}
