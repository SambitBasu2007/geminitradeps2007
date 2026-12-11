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
