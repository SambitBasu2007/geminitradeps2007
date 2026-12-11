import type { Bar, Chart, Fetched } from "../shared/types.js";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const TIMEOUT_MS = 10_000;
const RETRIES = 2;
const BACKOFF_MS = 600;

interface ChartRequest {
  range: string;
  interval: string;
}

interface YahooMeta {
  symbol?: string;
  gmtoffset?: number;
}

interface YahooQuote {
  open?: (number | null)[];
  high?: (number | null)[];
  low?: (number | null)[];
  close?: (number | null)[];
  volume?: (number | null)[];
}

interface YahooResult {
  meta?: YahooMeta;
  timestamp?: (number | null)[];
  indicators?: { quote?: YahooQuote[] };
}

interface YahooBody {
  chart?: {
    result?: YahooResult[] | null;
    error?: { code?: string | null; description?: string | null } | null;
  } | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Turn a Yahoo chart body into bars, dropping null closes and filling the rest. */
function parseChart(symbol: string, body: unknown): Fetched<Chart> {
  const chart = (body as YahooBody | null)?.chart;
  if (!chart) return { ok: false, error: "invalid response" };
  if (chart.error) {
    const message = chart.error.description ?? chart.error.code ?? "yahoo error";
    return { ok: false, error: message };
  }

  const result = chart.result?.[0];
  const timestamps = result?.timestamp;
  if (!result || !Array.isArray(timestamps) || timestamps.length === 0) {
    return { ok: false, error: "empty result" };
  }

  const quote = result.indicators?.quote?.[0] ?? {};
  const bars: Bar[] = [];

  for (let i = 0; i < timestamps.length; i++) {
    const t = timestamps[i];
    const c = quote.close?.[i];
    if (typeof t !== "number" || !Number.isFinite(t)) continue;
    if (typeof c !== "number" || !Number.isFinite(c)) continue;

    bars.push({
      t,
      o: numOr(quote.open?.[i], c),
      h: numOr(quote.high?.[i], c),
      l: numOr(quote.low?.[i], c),
      c,
      v: numOr(quote.volume?.[i], 0),
    });
  }

  if (bars.length === 0) return { ok: false, error: "no bars" };

  return {
    ok: true,
    data: {
      symbol: result.meta?.symbol ?? symbol,
      gmtoffset: numOr(result.meta?.gmtoffset, 0),
      bars,
    },
  };
}

/**
 * One Yahoo chart request. Never throws: timeouts, 429s and 5xx responses are
 * retried at most twice, everything else comes back as a typed error.
 */
export async function fetchChart(
  symbol: string,
  opts: ChartRequest & { timeoutMs?: number; retries?: number },
): Promise<Fetched<Chart>> {
  const params = new URLSearchParams({
    range: opts.range,
    interval: opts.interval,
    includePrePost: "false",
  });
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params.toString()}`;
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const retries = opts.retries ?? RETRIES;

  let lastError = "request failed";

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(BACKOFF_MS);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });

      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status}`;
        continue;
      }
      if (!response.ok) {
        return { ok: false, error: `HTTP ${response.status}` };
      }

      return parseChart(symbol, await response.json());
    } catch {
      lastError = controller.signal.aborted ? "timeout" : "network error";
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Fetch many symbols with bounded concurrency, a small stagger between starts
 * and an overall time budget. Results come back in input order; anything not
 * attempted before the budget runs out is reported as "time budget".
 */
export async function fetchMany(
  symbols: string[],
  opts: ChartRequest & { timeoutMs?: number; retries?: number },
  concurrency = 6,
  budgetMs = 80_000,
): Promise<Fetched<Chart>[]> {
  const results: Fetched<Chart>[] = symbols.map(() => ({ ok: false, error: "time budget" }));
  const started = Date.now();
  let next = 0;

  const worker = async (): Promise<void> => {
    while (true) {
      const index = next++;
      if (index >= symbols.length) return;
      if (Date.now() - started > budgetMs) return;
      if (index > 0) await sleep(150);
      results[index] = await fetchChart(symbols[index]!, opts);
    }
  };

  const workers = Math.min(Math.max(concurrency, 1), symbols.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));

  return results;
}
