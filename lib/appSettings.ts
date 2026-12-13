import type { SupabaseClient } from "@supabase/supabase-js";
import { intEnv, retentionDays } from "./env.js";

export interface AppSettings {
  aiEnabled: boolean;
  retentionDays: number;
  topN: number;
  nextN: number;
  minScoreHighlight: number;
  explainLimitPerDay: number;
}

const CACHE_MS = 60_000;

interface CacheEntry {
  at: number;
  value: AppSettings;
}

let cache: CacheEntry | null = null;

/** Built-in defaults with the environment variables where they still apply. */
export function fallbackAppSettings(): AppSettings {
  const explain = intEnv("EXPLAIN_LIMIT_PER_DAY", 5);
  return {
    aiEnabled: true,
    retentionDays: retentionDays(),
    topN: 5,
    nextN: 15,
    minScoreHighlight: 60,
    explainLimitPerDay: Math.min(30, Math.max(0, explain)),
  };
}

function intInRange(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isInteger(parsed) &&
    parsed >= minimum &&
    parsed <= maximum
    ? parsed
    : fallback;
}

/** Read the single row, falling back field by field to the environment/defaults. */
export function appSettingsFromRow(
  row: Record<string, unknown> | null,
  fallback: AppSettings = fallbackAppSettings(),
): AppSettings {
  if (!row) return { ...fallback };
  return {
    aiEnabled: typeof row.ai_enabled === "boolean" ? row.ai_enabled : fallback.aiEnabled,
    retentionDays: intInRange(row.retention_days, fallback.retentionDays, 3, 60),
    topN: intInRange(row.top_n, fallback.topN, 3, 10),
    nextN: intInRange(row.next_n, fallback.nextN, 5, 30),
    minScoreHighlight: intInRange(
      row.min_score_highlight,
      fallback.minScoreHighlight,
      0,
      100,
    ),
    explainLimitPerDay: intInRange(
      row.explain_limit_per_day,
      fallback.explainLimitPerDay,
      0,
      30,
    ),
  };
}

/** Load the row with a 60-second cache; unreadable rows use the fallback. */
export async function loadAppSettings(
  client: SupabaseClient,
  nowMs: number = Date.now(),
): Promise<AppSettings> {
  if (cache && nowMs - cache.at < CACHE_MS) return cache.value;

  const fallback = fallbackAppSettings();
  const { data, error } = await client
    .from("app_settings")
    .select(
      "ai_enabled,retention_days,top_n,next_n,min_score_highlight,explain_limit_per_day",
    )
    .eq("id", 1)
    .maybeSingle();

  if (error) console.error(error.message);
  const value = error
    ? { ...fallback }
    : appSettingsFromRow((data as Record<string, unknown> | null) ?? null, fallback);

  cache = { at: nowMs, value };
  return value;
}

export function clearAppSettingsCache(): void {
  cache = null;
}

interface Validation {
  ok: true;
  settings: AppSettings;
}

interface ValidationError {
  ok: false;
  error: string;
}

/** Validate a PUT body against the same ranges as the SQL constraints. */
export function validateAppSettings(input: unknown): Validation | ValidationError {
  if (typeof input !== "object" || input === null) {
    return { ok: false, error: "Expected a settings object" };
  }
  const body = input as Record<string, unknown>;

  if (typeof body.aiEnabled !== "boolean") {
    return { ok: false, error: "aiEnabled must be true or false" };
  }

  const ranges: Array<[keyof AppSettings, number, number]> = [
    ["retentionDays", 3, 60],
    ["topN", 3, 10],
    ["nextN", 5, 30],
    ["minScoreHighlight", 0, 100],
    ["explainLimitPerDay", 0, 30],
  ];

  for (const [key, minimum, maximum] of ranges) {
    const value = body[key];
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < minimum ||
      value > maximum
    ) {
      return { ok: false, error: `${key} must be a whole number from ${minimum} to ${maximum}` };
    }
  }

  return {
    ok: true,
    settings: {
      aiEnabled: body.aiEnabled,
      retentionDays: body.retentionDays as number,
      topN: body.topN as number,
      nextN: body.nextN as number,
      minScoreHighlight: body.minScoreHighlight as number,
      explainLimitPerDay: body.explainLimitPerDay as number,
    },
  };
}

/** Owner controls for the Nifty 500 universe. */
export interface UniverseSettings {
  nifty500Enabled: boolean;
  nifty500Candidates: number;
  nifty500MinTradedValue: number;
}

const UNIVERSE_CACHE_MS = 60_000;

interface UniverseCacheEntry {
  at: number;
  value: UniverseSettings;
}

let universeCache: UniverseCacheEntry | null = null;

/** Defaults used when the Nifty 500 columns cannot be read. */
export function fallbackUniverseSettings(): UniverseSettings {
  return {
    nifty500Enabled: true,
    nifty500Candidates: 100,
    nifty500MinTradedValue: 50_000_000,
  };
}

/** Read the three Nifty 500 fields from an app_settings row, field by field. */
export function universeSettingsFromRow(
  row: Record<string, unknown> | null,
  fallback: UniverseSettings = fallbackUniverseSettings(),
): UniverseSettings {
  if (!row) return { ...fallback };
  const minTraded =
    typeof row.nifty500_min_traded_value === "string"
      ? Number(row.nifty500_min_traded_value)
      : row.nifty500_min_traded_value;
  return {
    nifty500Enabled:
      typeof row.nifty500_enabled === "boolean" ? row.nifty500_enabled : fallback.nifty500Enabled,
    nifty500Candidates: intInRange(
      row.nifty500_candidates,
      fallback.nifty500Candidates,
      40,
      150,
    ),
    nifty500MinTradedValue:
      typeof minTraded === "number" && Number.isSafeInteger(minTraded) && minTraded >= 0
        ? Math.floor(minTraded)
        : fallback.nifty500MinTradedValue,
  };
}

/** Load the Nifty 500 controls with their own 60-second cache. */
export async function loadUniverseSettings(
  client: SupabaseClient,
  nowMs: number = Date.now(),
): Promise<UniverseSettings> {
  if (universeCache && nowMs - universeCache.at < UNIVERSE_CACHE_MS) return universeCache.value;

  const fallback = fallbackUniverseSettings();
  const { data, error } = await client
    .from("app_settings")
    .select("nifty500_enabled,nifty500_candidates,nifty500_min_traded_value")
    .eq("id", 1)
    .maybeSingle();

  if (error) console.error(error.message);
  const value = error
    ? { ...fallback }
    : universeSettingsFromRow((data as Record<string, unknown> | null) ?? null, fallback);

  universeCache = { at: nowMs, value };
  return value;
}

export function clearUniverseSettingsCache(): void {
  universeCache = null;
}

/** Validate the optional Nifty 500 fields in an owner PUT body. */
export function validateUniverseSettings(
  input: unknown,
  fallback: UniverseSettings = fallbackUniverseSettings(),
): { ok: true; settings: UniverseSettings } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null) {
    return { ok: false, error: "Expected a settings object" };
  }
  const body = input as Record<string, unknown>;

  let enabled = fallback.nifty500Enabled;
  if (body.nifty500Enabled !== undefined) {
    if (typeof body.nifty500Enabled !== "boolean") {
      return { ok: false, error: "nifty500Enabled must be true or false" };
    }
    enabled = body.nifty500Enabled;
  }

  let candidates = fallback.nifty500Candidates;
  if (body.nifty500Candidates !== undefined) {
    const value = body.nifty500Candidates;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 40 ||
      value > 150
    ) {
      return { ok: false, error: "nifty500Candidates must be a whole number from 40 to 150" };
    }
    candidates = value;
  }

  let minTraded = fallback.nifty500MinTradedValue;
  if (body.nifty500MinTradedValue !== undefined) {
    const value = body.nifty500MinTradedValue;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
      return { ok: false, error: "nifty500MinTradedValue must be a whole number of 0 or more" };
    }
    minTraded = value;
  }

  return {
    ok: true,
    settings: {
      nifty500Enabled: enabled,
      nifty500Candidates: candidates,
      nifty500MinTradedValue: minTraded,
    },
  };
}

/** Write the three Nifty 500 fields and clear their cache. */
export async function saveUniverseSettings(
  client: SupabaseClient,
  settings: UniverseSettings,
  updatedBy: string,
): Promise<void> {
  const { error } = await client
    .from("app_settings")
    .update({
      nifty500_enabled: settings.nifty500Enabled,
      nifty500_candidates: settings.nifty500Candidates,
      nifty500_min_traded_value: settings.nifty500MinTradedValue,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy,
    })
    .eq("id", 1);

  if (error) throw new Error(error.message);
  clearUniverseSettingsCache();
}

/** Write the row and clear the cache, so the next read sees the change. */
export async function saveAppSettings(
  client: SupabaseClient,
  settings: AppSettings,
  updatedBy: string,
): Promise<void> {
  const { error } = await client
    .from("app_settings")
    .update({
      ai_enabled: settings.aiEnabled,
      retention_days: settings.retentionDays,
      top_n: settings.topN,
      next_n: settings.nextN,
      min_score_highlight: settings.minScoreHighlight,
      explain_limit_per_day: settings.explainLimitPerDay,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy,
    })
    .eq("id", 1);

  if (error) throw new Error(error.message);
  clearAppSettingsCache();
}
