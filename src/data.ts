import type { SupabaseClient } from "@supabase/supabase-js";
import { cached } from "./cache.js";
import { DEFAULT_UNIVERSE, UNIVERSES } from "../lib/config.js";
import type {
  IndexQuote,
  PaperTrade,
  Ranking,
  Review,
  TradeCheckResult,
  Universe,
} from "../shared/types.js";

export type ReportKind = "morning" | "evening";
export type ReportStatus = "ok" | "partial" | "skipped" | "failed";

export interface ReportRow {
  id: string;
  run_date: string;
  kind: ReportKind;
  universe?: Universe;
  status: ReportStatus;
  note: string | null;
  market: IndexQuote[] | null;
  ranking: Ranking | null;
  review: Review | null;
  ai_text: string | null;
  ai_error: string | null;
  /** First three ranked symbols, written by runReport for the History list. */
  top_symbols?: string[] | null;
  created_at: string;
}

/** The report columns the History list needs: no ranking and no AI text. */
export type ReportHeaderRow = Pick<
  ReportRow,
  "id" | "run_date" | "kind" | "universe" | "status" | "note" | "created_at" | "top_symbols"
>;

export interface CheckRow {
  id: string;
  symbol: string;
  result: TradeCheckResult;
  ai_text: string | null;
  created_at: string;
}

export interface SettingsRow {
  budget: number;
  max_loss_per_trade: number;
  max_daily_loss: number;
  max_order: number;
  default_stop: "or-mid" | "or-low";
  default_target: number;
  default_replays: number;
  cash_buffer_pct: number;
  max_position_pct: number;
  min_reward_risk: number;
  pinned: string[];
}

export const DEFAULT_SETTINGS: SettingsRow = {
  budget: 5000,
  max_loss_per_trade: 50,
  max_daily_loss: 150,
  max_order: 4000,
  default_stop: "or-mid",
  default_target: 2,
  default_replays: 10_000,
  cash_buffer_pct: 10,
  max_position_pct: 75,
  min_reward_risk: 1,
  pinned: [],
};

export interface WatchlistRow {
  symbol: string;
  position: number;
}

function fail(error: { message: string }): never {
  throw new Error(error.message);
}

/** The shape both column-fallback readers return. */
interface Rows {
  data: unknown[] | null;
  error: { message: string } | null;
}

/** Newest reports first for one universe, up to `limit` rows. */
export function getRecentReports(
  client: SupabaseClient,
  limit = 60,
  universe: Universe = DEFAULT_UNIVERSE,
): Promise<ReportRow[]> {
  // Reports change twice a day. A page reload must see a new report at once,
  // so this one is kept in memory only.
  return cached(`reports:recent:${universe}:${limit}`, 60_000, async () => {
    let query = client
      .from("reports")
      .select("*")
      .eq("universe", universe)
      .order("run_date", { ascending: false })
      .limit(limit);
    const { data, error } = await query;
    if (error) fail(error);

    return ((data ?? []) as ReportRow[]).slice().sort((a, b) => {
      if (a.run_date !== b.run_date) return a.run_date < b.run_date ? 1 : -1;
      return String(a.created_at) < String(b.created_at) ? 1 : -1;
    });
  }, { persist: false });
}

/** Light report headers for one universe, newest first. No JSON columns. */
export function getReportHeaders(
  client: SupabaseClient,
  universe: Universe = DEFAULT_UNIVERSE,
  limit = 200,
): Promise<ReportHeaderRow[]> {
  return cached(`reports:headers:${universe}:${limit}`, 60_000, async () => {
    const select = "id,run_date,kind,universe,status,note,created_at";
    const read = async (columns: string): Promise<Rows> => {
      const result = await client
        .from("reports")
        .select(columns)
        .eq("universe", universe)
        .order("run_date", { ascending: false })
        .limit(limit);
      return { data: result.data as unknown[] | null, error: result.error };
    };

    let { data, error } = await read(`${select},top_symbols`);
    // A database without supabase/nifty500_fix.sql has no top_symbols column.
    if (error && error.message.includes("top_symbols")) ({ data, error } = await read(select));
    if (error) fail(error);

    return ((data ?? []) as ReportHeaderRow[]).slice().sort((a, b) => {
      if (a.run_date !== b.run_date) return a.run_date < b.run_date ? 1 : -1;
      return String(a.created_at) < String(b.created_at) ? 1 : -1;
    });
  }, { persist: false });
}

/** One report by id, or null when it no longer exists. */
export function getReport(client: SupabaseClient, id: string): Promise<ReportRow | null> {
  return cached(
    `reports:one:${id}`,
    60_000,
    async () => {
      const { data, error } = await client.from("reports").select("*").eq("id", id).maybeSingle();
      if (error) fail(error);
      return (data as ReportRow | null) ?? null;
    },
    { persist: false },
  );
}

/**
 * The report a Today tab shows: the newest complete one of that kind, else the
 * newest failed or skipped one so a holiday or a failure stays visible.
 */
function pickForKind<T extends { kind: string; status: string }>(
  reports: T[],
  kind: "morning" | "evening",
): T | null {
  const ofKind = reports.filter((row) => row.kind === kind);
  return ofKind.find((row) => row.status === "ok" || row.status === "partial") ?? ofKind[0] ?? null;
}

/** The latest report of each kind, for the Today tabs. */
export function latestByKind<T extends { kind: string; status: string }>(
  reports: T[],
): { morning: T | null; evening: T | null } {
  return {
    morning: pickForKind(reports, "morning"),
    evening: pickForKind(reports, "evening"),
  };
}

/** The newest report that carries a ranking, evening preferred on a tie. */
export function latestRanked(reports: ReportRow[]): ReportRow | null {
  const ranked = reports.filter(
    (row) => row.ranking !== null && (row.status === "ok" || row.status === "partial"),
  );
  const newest = ranked[0] ?? null;
  if (!newest) return null;
  return ranked.find((row) => row.run_date === newest.run_date && row.kind === "evening") ?? newest;
}

export function getPaperTrades(
  client: SupabaseClient,
  userId: string,
  limit = 200,
): Promise<PaperTrade[]> {
  return cached(`paper:${userId}:${limit}`, 60_000, async () => {
    const { data, error } = await client
      .from("paper_trades")
      .select("*")
      .eq("user_id", userId)
      .order("trade_date", { ascending: false })
      .limit(limit);
    if (error) fail(error);

    return ((data ?? []) as PaperTrade[]).map((row) => ({
      ...row,
      entry: Number(row.entry),
      stop: Number(row.stop),
      target: Number(row.target),
      qty: Number(row.qty),
      exit_price: row.exit_price === null ? null : Number(row.exit_price),
      pnl: row.pnl === null ? null : Number(row.pnl),
    }));
  });
}

export function getWatchlist(
  client: SupabaseClient,
  universe: Universe = DEFAULT_UNIVERSE,
): Promise<WatchlistRow[]> {
  return cached(`watchlist:${universe}`, 5 * 60_000, async () => {
    const read = async (columns: string): Promise<Rows> => {
      const result = await client
        .from("watchlist")
        .select(columns)
        .eq("universe", universe)
        .order("position", { ascending: true })
        .limit(UNIVERSES[universe].maxSymbols);
      return { data: result.data as unknown[] | null, error: result.error };
    };

    let { data, error } = await read("symbol,position,universe");
    // A database without the universe column in watchlist: fall back to the
    // plain read so the list still loads.
    if (error && error.message.includes("universe")) ({ data, error } = await read("symbol,position"));
    if (error) fail(error);

    return ((data ?? []) as WatchlistRow[]).map((row) => ({
      symbol: String(row.symbol),
      position: Number(row.position),
    }));
  });
}

function storedNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
}

export function getSettings(client: SupabaseClient, userId: string): Promise<SettingsRow | null> {
  return cached(`settings:${userId}`, 5 * 60_000, async () => {
    const { data, error } = await client
      .from("settings")
      .select(
        "budget,max_loss_per_trade,max_daily_loss,max_order,default_stop,default_target," +
          "default_replays,cash_buffer_pct,max_position_pct,min_reward_risk,pinned",
      )
      .eq("user_id", userId)
      .maybeSingle();
    if (error) fail(error);
    if (!data) return null;

    const row = data as unknown as Record<string, unknown>;
    const pinned = Array.isArray(row.pinned)
      ? row.pinned.filter((symbol): symbol is string => typeof symbol === "string").slice(0, 10)
      : [];

    return {
      budget: storedNumber(row.budget, DEFAULT_SETTINGS.budget),
      max_loss_per_trade: storedNumber(
        row.max_loss_per_trade,
        DEFAULT_SETTINGS.max_loss_per_trade,
      ),
      max_daily_loss: storedNumber(row.max_daily_loss, DEFAULT_SETTINGS.max_daily_loss),
      max_order: storedNumber(row.max_order, DEFAULT_SETTINGS.max_order),
      default_stop: row.default_stop === "or-low" ? "or-low" : "or-mid",
      default_target: [1, 1.5, 2].includes(Number(row.default_target))
        ? Number(row.default_target)
        : DEFAULT_SETTINGS.default_target,
      default_replays: [1_000, 5_000, 10_000].includes(Number(row.default_replays))
        ? Number(row.default_replays)
        : DEFAULT_SETTINGS.default_replays,
      cash_buffer_pct: storedNumber(row.cash_buffer_pct, DEFAULT_SETTINGS.cash_buffer_pct),
      max_position_pct: storedNumber(row.max_position_pct, DEFAULT_SETTINGS.max_position_pct),
      min_reward_risk: storedNumber(row.min_reward_risk, DEFAULT_SETTINGS.min_reward_risk),
      pinned,
    };
  });
}

export function getChecks(
  client: SupabaseClient,
  userId: string,
  limit = 50,
): Promise<CheckRow[]> {
  return cached(`checks:${userId}:${limit}`, 60_000, async () => {
    const { data, error } = await client
      .from("checks")
      .select("id,symbol,result,ai_text,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) fail(error);

    return (data ?? []) as CheckRow[];
  });
}

export function getCheck(client: SupabaseClient, id: string): Promise<CheckRow | null> {
  return cached(`checks:one:${id}`, 60_000, async () => {
    const { data, error } = await client
      .from("checks")
      .select("id,symbol,result,ai_text,created_at")
      .eq("id", id)
      .maybeSingle();
    if (error) fail(error);
    return (data as CheckRow | null) ?? null;
  });
}

/** A short, safe message for an error box. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "Something went wrong.";
}
