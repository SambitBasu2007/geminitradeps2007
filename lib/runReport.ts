import type { SupabaseClient } from "@supabase/supabase-js";
import type { IndexQuote, Ranking, Review, StockStats, Universe } from "../shared/types.js";
import { loadAppSettings, loadUniverseSettings } from "./appSettings.js";
import { DEFAULT_UNIVERSE, INDICES } from "./config.js";
import { loadWatchlist, serviceClient } from "./db.js";
import { generateText } from "./gemini.js";
import { isTradingDay } from "./holidays.js";
import { computeStock } from "./indicators.js";
import { indexQuote } from "./market.js";
import { buildPrompt, compactEvening, compactMorning } from "./prompts.js";
import { settleOpenPaperTrades } from "./paperRun.js";
import { buildRanking } from "./rank.js";
import { scanUniverse } from "./scan.js";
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
  universe?: Universe;
}

const FETCH_CONCURRENCY = 6;
const FETCH_BUDGET_MS = 80_000;
const SCAN_BUDGET_MS = 200_000;
const MARKET_BUDGET_MS = 30_000;
const PARTIAL_SHARE = 0.2;

async function saveReport(
  client: SupabaseClient,
  row: Record<string, unknown>,
): Promise<void> {
  const { error } = await client
    .from("reports")
    .upsert(row, { onConflict: "run_date,kind,universe" });
  if (error) throw new Error(error.message);
}

/**
 * One scheduled run, shared by the morning and evening crons and by both
 * universes. Never throws for bad market data: a run that gets nothing is
 * stored as `failed`.
 */
export async function runReport(kind: ReportKind, opts: RunOptions = {}): Promise<RunReportResult> {
  const universe = opts.universe ?? DEFAULT_UNIVERSE;
  const nowMs = opts.now ?? Date.now();
  const runDate = istDate(nowMs);
  const client = serviceClient();
  const app = await loadAppSettings(client, nowMs);
  const uni = await loadUniverseSettings(client, nowMs);

  if (universe === "nifty500" && !uni.nifty500Enabled) {
    return { skipped: "Nifty 500 turned off" };
  }

  if (!isTradingDay(runDate)) {
    const note = isWeekend(runDate) ? "weekend" : "NSE holiday";
    await saveReport(
      client,
      {
        run_date: runDate,
        kind,
        universe,
        status: "skipped",
        note,
        market: null,
        ranking: null,
        review: null,
        ai_text: null,
        ai_error: null,
      },
    );
    return { kind, runDate, status: "skipped", scanned: 0, unavailable: 0, aiOk: false };
  }

  if (!opts.force) {
    let query = client
      .from("reports")
      .select("status")
      .eq("run_date", runDate)
      .eq("kind", kind)
      .eq("universe", universe);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);

    const status = (data as { status?: string } | null)?.status;
    if (status === "ok" || status === "partial") return { skipped: "already done" };
  }

  const watchlist = await loadWatchlist(client, universe);

  let market: IndexQuote[] = [];
  let ranking: Ranking;
  let stage1: Record<string, StockStats | null> = {};
  let budgetRanOut = false;
  let scanTimedOut = false;
  let scanFallbackUsed = false;
  let universeSize = watchlist.length;

  if (universe === "nifty500") {
    const indexCharts = await fetchMany(
      INDICES.map((spec) => spec.symbol),
      { range: "1y", interval: "1d" },
      FETCH_CONCURRENCY,
      MARKET_BUDGET_MS,
    );
    for (let i = 0; i < INDICES.length; i++) {
      const spec = INDICES[i]!;
      const chart = indexCharts[i];
      if (!chart?.ok) continue;
      const quote = indexQuote(spec.name, spec.symbol, chart.data.bars);
      if (quote) market.push(quote);
    }

    const scan = await scanUniverse({
      universe,
      symbols: watchlist,
      budgetMs: SCAN_BUDGET_MS,
      candidates: uni.nifty500Candidates,
      minTradedValue: uni.nifty500MinTradedValue,
    });
    ranking = scan.ranking;
    stage1 = scan.stage1;
    scanTimedOut = scan.timedOut;
    scanFallbackUsed = scan.fallbackUsed;
    universeSize = scan.ranking.universeSize ?? watchlist.length;
  } else {
    const symbols = [...INDICES.map((spec) => spec.symbol), ...watchlist];
    const charts = await fetchMany(
      symbols,
      { range: "1y", interval: "1d" },
      FETCH_CONCURRENCY,
      FETCH_BUDGET_MS,
    );

    for (let i = 0; i < INDICES.length; i++) {
      const spec = INDICES[i]!;
      const chart = charts[i];
      if (!chart?.ok) continue;
      const quote = indexQuote(spec.name, spec.symbol, chart.data.bars);
      if (quote) market.push(quote);
    }

    const statsBySymbol: Record<string, StockStats | null> = {};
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

    const built = buildRanking(statsBySymbol);
    ranking = { ...built, universe: "nifty50", universeSize: watchlist.length };
    stage1 = statsBySymbol;
  }

  const latestDate =
    [...market.map((quote) => quote.asOf), ...Object.values(stage1).flatMap((s) => (s ? [s.asOf] : []))]
      .sort()
      .at(-1) ?? runDate;
  const staleCount = Object.values(stage1).filter(
    (stats) => stats !== null && stats.asOf !== latestDate,
  ).length;

  let review: Review | null = null;
  if (kind === "evening") {
    let query = client
      .from("reports")
      .select("ranking")
      .eq("run_date", runDate)
      .eq("kind", "morning")
      .eq("universe", universe);
    const { data, error } = await query.maybeSingle();

    if (error) {
      console.error(error.message);
    } else {
      const morningRanking = (data as { ranking?: unknown } | null)?.ranking as Ranking | null | undefined;
      if (morningRanking && Array.isArray(morningRanking.all)) {
        const niftyChange = market.find((quote) => quote.symbol === "^NSEI")?.chgPct ?? null;
        review = reviewPicks(morningRanking.all, stage1, latestDate, niftyChange);
      }
    }
  }

  const hasStockData =
    universe === "nifty500"
      ? Object.values(stage1).some((stats) => stats !== null)
      : ranking.all.length > 0;
  const noData = market.length === 0 && !hasStockData;
  const unavailable = ranking.unavailable.length;
  const unavailableShare = universeSize > 0 ? unavailable / universeSize : 0;
  const partial =
    !noData &&
    (budgetRanOut || scanTimedOut || scanFallbackUsed || unavailableShare >= PARTIAL_SHARE);
  const status: ReportStatus = noData ? "failed" : partial ? "partial" : "ok";

  const notes: string[] = [];
  if (kind === "evening" && staleCount > 0) {
    notes.push(`${staleCount} symbols were not from ${latestDate}`);
  }
  if (budgetRanOut) notes.push("time budget ran out");
  if (scanTimedOut) notes.push("scan time budget ran out");
  if (universe === "nifty500" && ranking.fallbackUsed) {
    notes.push("batch scan fallback used");
  }
  if (universe === "nifty500" && (ranking.illiquid ?? 0) > 0) {
    notes.push(`${ranking.illiquid} below the liquidity filter`);
  }
  if (unavailable > 0) notes.push(`${unavailable} of ${universeSize} symbols unavailable`);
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
    const answer = await generateText(buildPrompt(kind, payload, universe));
    if (answer.ok) aiText = answer.data;
    else aiError = answer.error;
  }

  await saveReport(
    client,
    {
      run_date: runDate,
      kind,
      universe,
      status,
      note,
      market: market.length > 0 ? market : null,
      ranking,
      review,
      ai_text: aiText,
      ai_error: aiError,
    },
  );

  // Paper-trade settlement and cleanup belong to the Nifty 50 evening run only.
  if (kind === "evening" && universe === "nifty50") {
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
