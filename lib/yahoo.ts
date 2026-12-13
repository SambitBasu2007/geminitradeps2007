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

/** One symbol's closes from the batch 'spark' endpoint. */
export interface SparkSeries {
  symbol: string;
  gmtoffset: number;
  t: number[];
  c: (number | null)[];
  regularMarketPrice?: number;
  regularMarketVolume?: number;
}

interface SparkResult {
  symbol?: string;
  response?: Array<{
    meta?: {
      symbol?: string;
      gmtoffset?: number;
      regularMarketPrice?: number;
      regularMarketVolume?: number;
    };
    timestamp?: (number | null)[];
    indicators?: { quote?: Array<{ close?: (number | null)[] }> };
  }>;
}

interface SparkBody {
  spark?: {
    result?: SparkResult[] | null;
    error?: { code?: string | null; description?: string | null } | null;
  } | null;
}

const SPARK_BATCH = 20;

/** Turn one spark body into series keyed by symbol. */
function parseSpark(body: unknown): Record<string, SparkSeries> {
  const result = (body as SparkBody | null)?.spark?.result;
  const series: Record<string, SparkSeries> = {};
  if (!Array.isArray(result)) return series;

  for (const item of result) {
    const response = item.response?.[0];
    const symbol = item.symbol ?? response?.meta?.symbol;
    if (!symbol || !response) continue;
    const timestamps = response.timestamp ?? [];
    const closes = response.indicators?.quote?.[0]?.close ?? [];
    if (timestamps.length === 0) continue;

    series[symbol] = {
      symbol,
      gmtoffset: numOr(response.meta?.gmtoffset, 0),
      t: timestamps.map((t) => (typeof t === "number" && Number.isFinite(t) ? t : 0)),
      c: closes.map((c) => (typeof c === "number" && Number.isFinite(c) ? c : null)),
      regularMarketPrice:
        typeof response.meta?.regularMarketPrice === "number"
          ? response.meta.regularMarketPrice
          : undefined,
      regularMarketVolume:
        typeof response.meta?.regularMarketVolume === "number"
          ? response.meta.regularMarketVolume
          : undefined,
    };
  }

  return series;
}

/**
 * One batch spark request for up to 20 symbols. Same headers, timeout and
 * retry rules as fetchChart; never throws.
 */
export async function fetchSpark(
  symbols: string[],
  opts: { range: string; interval: string },
): Promise<Fetched<Record<string, SparkSeries>>> {
  if (symbols.length === 0) return { ok: true, data: {} };
  if (symbols.length > SPARK_BATCH) return { ok: false, error: "batch too large" };

  const params = new URLSearchParams({
    symbols: symbols.map((symbol) => symbol).join(","),
    range: opts.range,
    interval: opts.interval,
  });
  const url = `https://query1.finance.yahoo.com/v7/finance/spark?${params.toString()}`;

  let lastError = "request failed";

  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await sleep(BACKOFF_MS);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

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
        lastError = `HTTP ${response.status}`;
        break;
      }

      const parsed = parseSpark(await response.json());
      if (Object.keys(parsed).length === 0) {
        lastError = "empty result";
        continue;
      }
      return { ok: true, data: parsed };
    } catch {
      lastError = controller.signal.aborted ? "timeout" : "network error";
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Batch spark fetch for a whole universe. Splits into 20-symbol requests with
 * bounded concurrency, a small stagger and an overall time budget. Symbols
 * Yahoo does not know are reported as `missing`; a run that hit the budget is
 * reported as `timedOut`.
 */
export async function fetchSparkMany(
  symbols: string[],
  opts: { range: string; interval: string },
  run: { concurrency?: number; staggerMs?: number; budgetMs: number },
): Promise<{
  series: Record<string, SparkSeries>;
  missing: string[];
  failed: string[];
  timedOut: boolean;
}> {
  const concurrency = Math.max(1, run.concurrency ?? 3);
  const staggerMs = run.staggerMs ?? 200;
  const budgetMs = run.budgetMs;
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += SPARK_BATCH) {
    batches.push(symbols.slice(i, i + SPARK_BATCH));
  }

  const series: Record<string, SparkSeries> = {};
  const failed: string[] = [];
  const started = Date.now();
  let next = 0;
  let timedOut = false;

  const worker = async (): Promise<void> => {
    while (true) {
      const index = next++;
      if (index >= batches.length) return;
      if (Date.now() - started > budgetMs) {
        timedOut = true;
        return;
      }
      if (index > 0) await sleep(staggerMs);

      const range = opts.range;
      let result = await fetchSpark(batches[index]!, { range, interval: opts.interval });
      if (!result.ok && range === "1y") {
        result = await fetchSpark(batches[index]!, { range: "2y", interval: opts.interval });
      }
      if (result.ok) Object.assign(series, result.data);
      else failed.push(...batches[index]!);
    }
  };

  const workers = Math.min(concurrency, batches.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));

  const missing = symbols.filter((symbol) => !(symbol in series));
  if (Date.now() - started > budgetMs) timedOut = true;

  return { series, missing, failed, timedOut };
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
