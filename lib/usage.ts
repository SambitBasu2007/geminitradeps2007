import type { SupabaseClient } from "@supabase/supabase-js";
import { intEnv } from "./env.js";
import { istDayStartMs } from "./time.js";

type UsageKind = "check" | "explain" | "rescan";

interface DailyLimits {
  check: number;
  explain: number;
  rescan: number;
}

/** Daily per-user limits, from the environment with safe defaults. */
export function limits(explainOverride?: number): DailyLimits {
  return {
    check: intEnv("CHECK_LIMIT_PER_DAY", 30),
    explain: explainOverride ?? intEnv("EXPLAIN_LIMIT_PER_DAY", 5),
    rescan: intEnv("RESCAN_LIMIT_PER_DAY", 10),
  };
}

/** Usage rows of one kind since the start of the current IST day. */
export async function countToday(
  client: SupabaseClient,
  userId: string,
  kind: UsageKind,
  nowMs: number = Date.now(),
): Promise<number> {
  const since = new Date(istDayStartMs(nowMs)).toISOString();
  const { count, error } = await client
    .from("usage_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", kind)
    .gte("created_at", since);

  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Today's usage counts of every kind, in one query. */
export async function countsToday(
  client: SupabaseClient,
  userId: string,
  nowMs: number = Date.now(),
): Promise<Record<UsageKind, number>> {
  const counts: Record<UsageKind, number> = { check: 0, explain: 0, rescan: 0 };
  const since = new Date(istDayStartMs(nowMs)).toISOString();
  const { data, error } = await client
    .from("usage_log")
    .select("kind")
    .eq("user_id", userId)
    .gte("created_at", since);

  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as Array<{ kind?: unknown }>) {
    if (row.kind === "check" || row.kind === "explain" || row.kind === "rescan") {
      counts[row.kind]++;
    }
  }
  return counts;
}

/** Record one use of a quota. */
export async function logUsage(
  client: SupabaseClient,
  userId: string,
  kind: UsageKind,
): Promise<void> {
  const { error } = await client.from("usage_log").insert({ user_id: userId, kind });
  if (error) throw new Error(error.message);
}
