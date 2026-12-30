import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Ranking, StockStats, Universe } from "../shared/types.js";
import { loadUniverseSettings } from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { DEFAULT_UNIVERSE, isUniverse } from "../lib/config.js";
import { loadWatchlist, serviceClient } from "../lib/db.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { computeStock } from "../lib/indicators.js";
import { buildRanking } from "../lib/rank.js";
import { scanUniverse } from "../lib/scan.js";
import { countToday, limits, logUsage } from "../lib/usage.js";
import { fetchMany } from "../lib/yahoo.js";

export const config = { maxDuration: 300 };

const CACHE_MS = 10 * 60_000;
const FETCH_CONCURRENCY = 6;
const FETCH_BUDGET_MS = 80_000;
const SCAN_BUDGET_MS = 120_000;

interface CacheEntry {
  ranking: Ranking;
  scannedAt: string;
  at: number;
}

const cache = new Map<Universe, CacheEntry>();

/** Test seam; production never clears the cache by hand. */
export function clearRescanCache(): void {
  cache.clear();
}

function bodyOf(req: VercelRequest): { ok: true; value: unknown } | { ok: false } {
  const raw = req.body as unknown;
  if (raw === undefined || raw === "") return { ok: true, value: {} };
  if (typeof raw === "string") {
    try {
      return { ok: true, value: JSON.parse(raw) as unknown };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: raw };
}

async function buildWatchlistRanking(): Promise<Ranking> {
  const client = serviceClient();
  const watchlist = await loadWatchlist(client, "nifty50");
  const charts = await fetchMany(
    watchlist,
    { range: "1y", interval: "1d" },
    FETCH_CONCURRENCY,
    FETCH_BUDGET_MS,
  );

  const statsBySymbol: Record<string, StockStats | null> = {};
  for (let i = 0; i < watchlist.length; i++) {
    const symbol = watchlist[i]!;
    const chart = charts[i];
    statsBySymbol[symbol] = chart?.ok
      ? computeStock(chart.data.bars, chart.data.gmtoffset, Date.now())
      : null;
  }

  return buildRanking(statsBySymbol);
}

async function buildNifty500Ranking(): Promise<Ranking> {
  const client = serviceClient();
  const [watchlist, uni] = await Promise.all([
    loadWatchlist(client, "nifty500"),
    loadUniverseSettings(client),
  ]);
  if (watchlist.length === 0) {
    throw new Error("The Nifty 500 list is empty. Run the seed.");
  }
  const scan = await scanUniverse({
    universe: "nifty500",
    symbols: watchlist,
    budgetMs: SCAN_BUDGET_MS,
    candidates: uni.nifty500Candidates,
    minTradedValue: uni.nifty500MinTradedValue,
    nowMs: Date.now(),
  });
  return scan.ranking;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  noStore(res);

  if (req.method !== "POST") {
    fail(res, 405, "Method not allowed");
    return;
  }

  try {
    const user = await requireUser(req);
    if (!user) {
      fail(res, 401, "Not signed in");
      return;
    }

    const parsedBody = bodyOf(req);
    if (
      !parsedBody.ok ||
      typeof parsedBody.value !== "object" ||
      parsedBody.value === null ||
      Array.isArray(parsedBody.value)
    ) {
      fail(res, 400, "Expected a JSON object");
      return;
    }
    const requested = (parsedBody.value as Record<string, unknown>).universe;
    if (requested !== undefined && !isUniverse(requested)) {
      fail(res, 400, "Unknown universe");
      return;
    }
    const universe: Universe = isUniverse(requested) ? requested : DEFAULT_UNIVERSE;
    const usageCost = universe === "nifty500" ? 3 : 1;

    const client = serviceClient();
    const daily = limits();
    const used = await countToday(client, user.id, "rescan");
    const now = Date.now();
    const entry = cache.get(universe);

    if (entry && now - entry.at < CACHE_MS) {
      noStore(res);
      res.status(200).json({
        universe,
        ranking: entry.ranking,
        scannedAt: entry.scannedAt,
        quota: { rescanLeft: Math.max(0, daily.rescan - used) },
        cached: true,
      });
      return;
    }

    if (used + usageCost > daily.rescan) {
      noStore(res);
      res.status(429).json({
        error: "Daily rescan limit reached",
        quota: { rescanLeft: Math.max(0, daily.rescan - used) },
      });
      return;
    }

    const ranking = universe === "nifty500" ? await buildNifty500Ranking() : await buildWatchlistRanking();
    for (let i = 0; i < usageCost; i++) {
      await logUsage(client, user.id, "rescan");
    }

    const scannedAt = new Date(now).toISOString();
    cache.set(universe, { ranking, scannedAt, at: now });

    res.status(200).json({
      universe,
      ranking,
      scannedAt,
      quota: { rescanLeft: Math.max(0, daily.rescan - used - usageCost) },
      cached: false,
    });
  } catch (error) {
    catchError(res, error);
  }
}
