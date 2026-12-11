import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Ranking, StockStats } from "../shared/types.js";
import { requireUser } from "../lib/auth.js";
import { loadWatchlist, serviceClient } from "../lib/db.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { computeStock } from "../lib/indicators.js";
import { buildRanking } from "../lib/rank.js";
import { countToday, limits, logUsage } from "../lib/usage.js";
import { fetchMany } from "../lib/yahoo.js";

const CACHE_MS = 10 * 60_000;
const FETCH_CONCURRENCY = 6;
const FETCH_BUDGET_MS = 80_000;

interface CacheEntry {
  ranking: Ranking;
  scannedAt: string;
  at: number;
}

let cache: CacheEntry | null = null;

/** Test seam; production never clears the cache by hand. */
export function clearRescanCache(): void {
  cache = null;
}

async function buildWatchlistRanking(): Promise<Ranking> {
  const client = serviceClient();
  const watchlist = await loadWatchlist(client);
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
    statsBySymbol[symbol] = chart?.ok ? computeStock(chart.data.bars, chart.data.gmtoffset) : null;
  }

  return buildRanking(statsBySymbol);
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

    const client = serviceClient();
    const daily = limits();
    const used = await countToday(client, user.id, "rescan");
    const now = Date.now();

    if (cache && now - cache.at < CACHE_MS) {
      noStore(res);
      res.status(200).json({
        ranking: cache.ranking,
        scannedAt: cache.scannedAt,
        quota: { rescanLeft: Math.max(0, daily.rescan - used) },
        cached: true,
      });
      return;
    }

    if (used >= daily.rescan) {
      noStore(res);
      res.status(429).json({
        error: "Daily rescan limit reached",
        quota: { rescanLeft: 0 },
      });
      return;
    }

    const ranking = await buildWatchlistRanking();
    await logUsage(client, user.id, "rescan");

    const scannedAt = new Date(now).toISOString();
    cache = { ranking, scannedAt, at: now };

    res.status(200).json({
      ranking,
      scannedAt,
      quota: { rescanLeft: Math.max(0, daily.rescan - used - 1) },
      cached: false,
    });
  } catch (error) {
    catchError(res, error);
  }
}
