import type {
  IndexQuote,
  RankedStock,
  Ranking,
  ReportContent,
  Review,
  Universe,
} from "../shared/types.js";
import { INDICES, TOP_N } from "./config.js";

export type ReportKind = "morning" | "evening";

const FOOTER =
  "Data: Yahoo Finance (unofficial, may be delayed). Scores are a rule-based ranking of daily-chart " +
  "strength, not a prediction or a guarantee, and have not been backtested. Not financial advice.";

function currency(symbol: string): string {
  const upper = symbol.toUpperCase();
  return upper.endsWith(".NS") || upper.endsWith(".BO") ? "\u20b9" : "$";
}

function money(x: number): string {
  return x.toFixed(2);
}

function signedPct(x: number): string {
  return `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;
}

function indexLine(spec: { name: string; symbol: string }, market: IndexQuote[] | null): string {
  const quote = market?.find((row) => row.symbol === spec.symbol);
  if (!quote) return `${spec.name}: data unavailable`;
  return `${spec.name}: ${money(quote.close)} (${signedPct(quote.chgPct)}) as of ${quote.asOf}`;
}

function pickLine(row: RankedStock, index: number): string {
  const reasons = row.why.length > 0 ? ` | ${row.why.join(", ")}` : "";
  return (
    `${index}. ${row.symbol}: ${currency(row.symbol)}${money(row.stats.close)} ` +
    `(${signedPct(row.stats.chgPct)}) | score ${row.score}${reasons}`
  );
}

function reviewBlock(review: Review): string[] {
  const lines = ["REVIEW OF THIS MORNING'S TOP 5"];
  for (const row of review.rows.filter((item) => item.morningRank <= TOP_N)) {
    lines.push(
      `${row.symbol}: ${currency(row.symbol)}${money(row.closeThen)} to ` +
        `${currency(row.symbol)}${money(row.closeNow)} (${signedPct(row.changePct)})`,
    );
  }
  lines.push(review.note);
  return lines;
}

/**
 * The plain text behind "Copy as text". Mirrors plain_report/ranked_lines in
 * the Python pack, with one block per section.
 */
export function reportToText(
  kind: ReportKind,
  runDate: string,
  report: ReportContent,
  universe?: Universe,
): string {
  const { market, ranking, review, aiText } = report;
  const blocks: string[] = [];

  const scope = universe ?? ranking.universe;
  const isNifty500 = scope === "nifty500";
  const label = isNifty500 ? " (Nifty 500)" : "";
  blocks.push(`${kind === "morning" ? "MORNING" : "EVENING"} REPORT ${runDate}${label}`);

  blocks.push(INDICES.map((spec) => indexLine(spec, market)).join("\n"));

  blocks.push(`AI OUTLOOK\n${aiText ?? "AI outlook unavailable."}`);

  const totalScanned = isNifty500 ? ranking.universeSize ?? ranking.scanned : ranking.scanned;
  const scannedOk = isNifty500 ? ranking.scanned : ranking.all.length;
  const scan = [
    `SCANNED ${totalScanned} stocks: ${scannedOk} ok, ${ranking.unavailable.length} unavailable`,
  ];
  if (isNifty500) {
    const illiquid = ranking.illiquid ?? 0;
    const candidates = ranking.candidates ?? ranking.all.length;
    if (ranking.fallbackUsed) {
      scan.push(`${illiquid} below the liquidity filter. Full charts were used for the available symbols.`);
    } else {
      scan.push(
        `${illiquid} below the liquidity filter. The strongest ${candidates} were checked in full.`,
      );
    }
  }
  if (ranking.weakDay) {
    scan.push(`Weak day: the best score is only ${ranking.bestScore ?? 0}/100. Treat the list with extra caution.`);
  }
  blocks.push(scan.join("\n"));

  blocks.push(
    ["TOP 5 STRONGEST SETUPS (score /100, rule-based, not a guarantee)"]
      .concat(ranking.all.slice(0, 5).map((row, i) => pickLine(row, i + 1)))
      .join("\n"),
  );

  blocks.push(
    ["NEXT 15 CONTENDERS"]
      .concat(ranking.all.slice(5, 20).map((row, i) => pickLine(row, i + 1)))
      .join("\n"),
  );

  if (kind === "evening" && review) blocks.push(reviewBlock(review).join("\n"));

  if (ranking.unavailable.length > 0) {
    blocks.push(`Unavailable: ${ranking.unavailable.join(", ")}`);
  }

  blocks.push(FOOTER);

  return blocks.join("\n\n");
}
