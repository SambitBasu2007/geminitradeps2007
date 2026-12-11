import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NIFTY50 } from "./config.js";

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
 * Watchlist symbols in display order. Falls back to the built-in Nifty 50 when
 * the table is empty or the query fails, and never returns more than 60.
 */
export async function loadWatchlist(
  client: SupabaseClient,
  fallback: readonly string[] = NIFTY50,
): Promise<string[]> {
  const { data, error } = await client
    .from("watchlist")
    .select("symbol")
    .order("position", { ascending: true })
    .limit(60);

  if (error || !data || data.length === 0) return [...fallback].slice(0, 60);

  return data
    .map((row) => (row as { symbol?: unknown }).symbol)
    .filter((symbol): symbol is string => typeof symbol === "string")
    .slice(0, 60);
}
