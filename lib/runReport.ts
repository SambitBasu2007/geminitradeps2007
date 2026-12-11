import type { SupabaseClient } from "@supabase/supabase-js";
import type { IndexQuote, Ranking, Review, StockStats } from "../shared/types.js";
import { loadAppSettings } from "./appSettings.js";
import { INDICES } from "./config.js";
import { loadWatchlist, serviceClient } from "./db.js";
import { generateText } from "./gemini.js";
import { isTradingDay } from "./holidays.js";
import { computeStock } from "./indicators.js";
import { indexQuote } from "./market.js";
import { buildPrompt, compactEvening, compactMorning } from "./prompts.js";
import { settleOpenPaperTrades } from "./paperRun.js";
import { buildRanking } from "./rank.js";
import { reviewPicks } from "./review.js";
import { istDate, isWeekend } from "./time.js";
import { fetchMany } from "./yahoo.js";

export type ReportKind = "morning" | "evening";
export type ReportStatus = "ok" | "partial" | "skipped" | "failed";

interface RunSummary {
  kind: ReportKind;
  runDate: string;
  status: ReportStatus;
  scanned: number;
  unavailable: number;
  aiOk: boolean;
}

type RunReportResult = RunSummary | { skipped: string };

interface RunOptions {
  force?: boolean;
  now?: number;
}

const FETCH_CONCURRENCY = 6;
const FETCH_BUDGET_MS = 80_000;
const PARTIAL_SHARE = 0.2;

async function saveReport(client: SupabaseClient, row: Record<string, unknown>): Promise<void> {
  const { error } = await client
    .from("reports")
    .upsert(row, { onConflict: "run_date,kind" });
  if (error) throw new Error(error.message);
}

/**
 * One scheduled run, shared by the morning and evening crons. Never throws for
 * bad market data: a run that gets nothing is stored as `failed`.
 */
export async function runReport(kind: ReportKind, opts: RunOptions = {}): Promise<RunReportResult> {
  const nowMs = opts.now ?? Date.now();
  const runDate = istDate(nowMs);
  const client = serviceClient();
  const app = await loadAppSettings(client, nowMs);

  if (!isTradingDay(runDate)) {
    const note = isWeekend(runDate) ? "weekend" : "NSE holiday";
    await saveReport(client, {
      run_date: runDate,
      kind,
      status: "skipped",
      note,
      market: null,
      ranking: null,
      review: null,
      ai_text: null,
      ai_error: null,
    });
    return { kind, runDate, status: "skipped", scanned: 0, unavailable: 0, aiOk: false };
  }

  if (!opts.force) {
    const { data, error } = await client
      .from("reports")
      .select("status")
      .eq("run_date", runDate)
      .eq("kind", kind)
      .maybeSingle();
    if (error) throw new Error(error.message);

    const status = (data as { status?: string } | null)?.status;
    if (status === "ok" || status === "partial") return { skipped: "already done" };
  }

  const watchlist = await loadWatchlist(client);
  const symbols = [...INDICES.map((spec) => spec.symbol), ...watchlist];
  const charts = await fetchMany(
    symbols,
    { range: "1y", interval: "1d" },
    FETCH_CONCURRENCY,
    FETCH_BUDGET_MS,
  );

  const market: IndexQuote[] = [];
  for (let i = 0; i < INDICES.length; i++) {
    const spec = INDICES[i]!;
    const chart = charts[i];
    if (!chart?.ok) continue;
    const quote = indexQuote(spec.name, spec.symbol, chart.data.bars);
    if (quote) market.push(quote);
  }

  const statsBySymbol: Record<string, StockStats | null> = {};
  let budgetRanOut = false;
  for (let i = 0; i < watchlist.length; i++) {
    const symbol = watchlist[i]!;
    const chart = charts[INDICES.length + i];
    if (!chart?.ok) {
      statsBySymbol[symbol] = null;
      if (chart?.error === "time budget") budgetRanOut = true;
      continue;
    }
    statsBySymbol[symbol] = computeStock(chart.data.bars, chart.data.gmtoffset);
  }

  const ranking = buildRanking(statsBySymbol);
  const latestDate =
    [...market.map((quote) => quote.asOf), ...Object.values(statsBySymbol).flatMap((s) => (s ? [s.asOf] : []))]
      .sort()
      .at(-1) ?? runDate;
  const staleCount = Object.values(statsBySymbol).filter(
    (stats) => stats !== null && stats.asOf !== latestDate,
  ).length;

  let review: Review | null = null;
  if (kind === "evening") {
    const { data, error } = await client
      .from("reports")
      .select("ranking")
      .eq("run_date", runDate)
      .eq("kind", "morning")
      .maybeSingle();

    if (error) {
      console.error(error.message);
    } else {
      const morningRanking = (data as { ranking?: unknown } | null)?.ranking as Ranking | null | undefined;
      if (morningRanking && Array.isArray(morningRanking.all)) {
        const niftyChange = market.find((quote) => quote.symbol === "^NSEI")?.chgPct ?? null;
        review = reviewPicks(morningRanking.all, statsBySymbol, latestDate, niftyChange);
      }
    }
  }

  const noData = market.length === 0 && ranking.all.length === 0;
  const unavailable = ranking.unavailable.length;
  const unavailableShare = watchlist.length > 0 ? unavailable / watchlist.length : 0;
  const partial = !noData && (budgetRanOut || unavailableShare >= PARTIAL_SHARE);
  const status: ReportStatus = noData ? "failed" : partial ? "partial" : "ok";

  const notes: string[] = [];
  if (kind === "evening" && staleCount > 0) {
    notes.push(`${staleCount} symbols were not from ${latestDate}`);
  }
  if (budgetRanOut) notes.push("time budget ran out");
  if (unavailable > 0) notes.push(`${unavailable} of ${watchlist.length} symbols unavailable`);
  if (noData) notes.push("no market data");
  const note = notes.length > 0 ? notes.join("; ") : null;

  let aiText: string | null = null;
  let aiError: string | null = null;
  if (!noData && !app.aiEnabled) {
    aiError = "AI turned off by the owner";
  } else if (!noData) {
    const counts = { topN: app.topN, nextN: app.nextN };
    const payload =
      kind === "morning"
        ? compactMorning(market, ranking, counts)
        : compactEvening(market, ranking, review, counts);
    const answer = await generateText(buildPrompt(kind, payload));
    if (answer.ok) aiText = answer.data;
    else aiError = answer.error;
  }

  await saveReport(client, {
    run_date: runDate,
    kind,
    status,
    note,
    market: market.length > 0 ? market : null,
    ranking,
    review,
    ai_text: aiText,
    ai_error: aiError,
  });

  if (kind === "evening") {
    try {
      const settled = await settleOpenPaperTrades(client, runDate);
      if (settled.settled + settled.voided + settled.skipped > 0) {
        console.log(
          `paper trades: ${settled.settled} settled, ${settled.voided} void, ${settled.skipped} skipped`,
        );
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : "paper settlement failed");
    }

    try {
      const { error } = await client.rpc("cleanup_old_data", {
        keep_days: app.retentionDays,
      });
      if (error) console.error(error.message);
    } catch (error) {
      console.error(error instanceof Error ? error.message : "cleanup failed");
    }
  }

  return {
    kind,
    runDate,
    status,
    scanned: ranking.scanned,
    unavailable,
    aiOk: aiText !== null,
  };
}
