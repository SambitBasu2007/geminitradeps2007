import type { SupabaseClient } from "@supabase/supabase-js";
import type { IndexQuote, Ranking, Review, StockStats, Universe } from "../shared/types.js";
import { loadAppSettings, loadUniverseSettings } from "./appSettings.js";
import { DEFAULT_UNIVERSE, INDICES, UNIVERSES } from "./config.js";
import { loadWatchlist, serviceClient } from "./db.js";
import { generateText } from "./gemini.js";
import { isTradingDay } from "./holidays.js";
import { computeStock } from "./indicators.js";
import { indexQuote } from "./market.js";
import { buildPrompt, compactEvening, compactMorning } from "./prompts.js";
import { settleOpenPaperTrades } from "./paperRun.js";
import { buildInsights } from "./insights.js";
import { buildRanking } from "./rank.js";
import { SECTORS } from "./sectors.js";
import { scanUniverse } from "./scan.js";
import { reviewPicks } from "./review.js";
import { istDate, isWeekend } from "./time.js";
import { fetchMany } from "./yahoo.js";

export type ReportKind = "morning" | "evening";
export type ReportStatus = "ok" | "partial" | "skipped" | "failed";

interface RunSummary {
  kind: ReportKind;
  runDate: string;
  universe: Universe;
  status: ReportStatus;
  /** Symbols loaded from the watchlist for this run. */
  symbols: number;
  scanned: number;
  /** Symbols checked in full; null for the single-stage Nifty 50 scan. */
  candidates: number | null;
  unavailable: number;
  aiOk: boolean;
}

type RunReportResult = RunSummary | { skipped: string };

interface RunOptions {
  force?: boolean;
  now?: number;
  universe?: Universe;
}

function hasUsableRanking(value: unknown, universe: Universe): boolean {
  if (typeof value !== "object" || value === null) return false;
  const ranking = value as {
    all?: unknown;
    scanned?: unknown;
    universe?: unknown;
    universeSize?: unknown;
    candidates?: unknown;
  };
  if (
    !Array.isArray(ranking.all) ||
    ranking.all.length === 0 ||
    typeof ranking.scanned !== "number" ||
    ranking.scanned <= 0 ||
    (ranking.universe !== undefined && ranking.universe !== universe)
  ) {
    return false;
  }
  if (
    universe === "nifty500" &&
    (typeof ranking.universeSize !== "number" ||
      ranking.universeSize < 400 ||
      typeof ranking.candidates !== "number" ||
      ranking.candidates <= 0)
  ) {
    return false;
  }
  return true;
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
  if (!error) return;

  // A database without supabase/nifty500_fix.sql has no top_symbols column.
  // Save the report anyway rather than losing the whole run.
  if (error.message.includes("top_symbols")) {
    const { top_symbols: _dropped, ...rest } = row;
    const retry = await client
      .from("reports")
      .upsert(rest, { onConflict: "run_date,kind,universe" });
    if (!retry.error) return;
    throw new Error(retry.error.message);
  }
  throw new Error(error.message);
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
    // A weekend run writes nothing: a hand-triggered weekend row would
    // otherwise take a Today tab. A holiday still records its reason.
    if (isWeekend(runDate)) return { skipped: "weekend" };
    await saveReport(
      client,
      {
        run_date: runDate,
        kind,
        universe,
        status: "skipped",
        note: "NSE holiday",
        top_symbols: null,
        market: null,
        ranking: null,
        review: null,
        ai_text: null,
        ai_error: null,
      },
    );
    return {
      kind,
      runDate,
      universe,
      status: "skipped",
      symbols: 0,
      scanned: 0,
      candidates: null,
      unavailable: 0,
      aiOk: false,
    };
  }

  if (!opts.force) {
    let query = client
      .from("reports")
      .select("status,ranking")
      .eq("run_date", runDate)
      .eq("kind", kind)
      .eq("universe", universe);
    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);

    const saved = data as { status?: string; ranking?: unknown } | null;
    if (
      (saved?.status === "ok" || saved?.status === "partial") &&
      hasUsableRanking(saved.ranking, universe)
    ) {
      return { skipped: "already done" };
    }
  }

  const watchlist = await loadWatchlist(client, universe);
  const label = UNIVERSES[universe].label;

  // Guards for a bad list. An empty or placeholder list must never produce a
  // "Complete" report full of nothing.
  const saveUnusable = async (note: string): Promise<RunReportResult> => {
    await saveReport(client, {
      run_date: runDate,
      kind,
      universe,
      status: "failed",
      note,
      top_symbols: null,
      market: null,
      ranking: null,
      review: null,
      ai_text: null,
      ai_error: "The scan did not start: the stock list is not usable.",
    });
    return {
      kind,
      runDate,
      universe,
      status: "failed",
      symbols: watchlist.length,
      scanned: 0,
      candidates: null,
      unavailable: 0,
      aiOk: false,
    };
  };

  if (watchlist.length === 0) {
    return saveUnusable(`The ${label} list is empty. Run the seed.`);
  }
  if (universe === "nifty500" && watchlist.length < 400) {
    return saveUnusable(
      `The Nifty 500 list has ${watchlist.length} symbols (expected about 500). Run the seed.`,
    );
  }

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

  // The requested universe must be the one that was scanned and saved.
  if (ranking.universe !== undefined && ranking.universe !== universe) {
    throw new Error(
      `Universe mismatch: requested ${universe}, scanned ${ranking.universe}. Nothing was saved.`,
    );
  }

  const insights = buildInsights(stage1, (symbol) => SECTORS[symbol]);
  if (insights) ranking = { ...ranking, insights };

  const hasStockData = ranking.all.length > 0;
  // A run that scored no stock is never Complete or Partial, even when every
  // symbol was fetched. An empty list must not look like a good result.
  const noData = !hasStockData;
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
  if (ranking.scanned === 0) notes.push("no stocks could be scored");
  else if (!hasStockData) {
    notes.push(
      universe === "nifty500" && (ranking.illiquid ?? 0) > 0
        ? `no stock passed the scan: ${ranking.illiquid} were below the liquidity filter`
        : "no stocks could be scored",
    );
  } else if (market.length === 0) notes.push("no market data");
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
      top_symbols: ranking.all.slice(0, 3).map((row) => row.symbol),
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
    universe,
    status,
    symbols: universeSize,
    scanned: ranking.scanned,
    candidates: ranking.candidates ?? null,
    unavailable,
    aiOk: aiText !== null,
  };
}
