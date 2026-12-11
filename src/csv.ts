import type { RankedStock, TradeCheckResult } from "../shared/types.js";

type Cell = string | number | null | undefined;

/**
 * One CSV cell. Text starting with a spreadsheet formula character gets a
 * leading apostrophe, then the cell is quoted when it contains a comma, quote
 * or line break. Numbers are left as plain numbers.
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);

  let text = value;
  const numberLike = /^-?\d+(\.\d+)?$/.test(text);
  if (/^[=+@]/.test(text) || (text.startsWith("-") && !numberLike)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** A complete CSV document with CRLF line endings. */
export function csvDocument(headers: string[], rows: Cell[][]): string {
  return [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const RANKING_HEADERS = [
  "rank",
  "symbol",
  "score",
  "close",
  "day change %",
  "5-day change %",
  "RSI",
  "volume vs average",
  "from 20-day high %",
  "reasons",
];

/** The ranking table, using the same numbers the page shows. */
export function rankingCsv(rows: RankedStock[]): string {
  return csvDocument(
    RANKING_HEADERS,
    rows.map((row) => [
      row.rank,
      row.symbol,
      row.score,
      row.stats.close,
      row.stats.chgPct.toFixed(2),
      row.stats.chg5Pct === undefined ? "" : row.stats.chg5Pct.toFixed(2),
      row.stats.rsi === undefined ? "" : row.stats.rsi.toFixed(1),
      row.stats.volX === undefined ? "" : row.stats.volX.toFixed(2),
      row.stats.fromHigh20 === undefined ? "" : row.stats.fromHigh20.toFixed(2),
      row.why.join("; "),
    ]),
  );
}

interface CheckLike {
  symbol: string;
  created_at: string;
  result: TradeCheckResult;
  ai_text: string | null;
}

const CHECK_HEADERS = [
  "date",
  "symbol",
  "status",
  "verdict",
  "entry",
  "stop",
  "target",
  "quantity",
  "ai explanation",
];

/** Saved checks, newest first as the History page shows them. */
export function checksCsv(checks: CheckLike[]): string {
  return csvDocument(
    CHECK_HEADERS,
    checks.map((check) => {
      const result = check.result;
      const verdict = result.risk ? (result.risk.pass ? "PASS" : "BLOCK") : "";
      return [
        check.created_at.slice(0, 10),
        check.symbol,
        result.status,
        verdict,
        result.entry ?? "",
        result.plan?.stop ?? "",
        result.plan?.target ?? "",
        result.sizing?.qty ?? "",
        check.ai_text ?? "",
      ];
    }),
  );
}

/** Build and click a download link, then release the object URL. */
export function downloadCsv(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  link.click();
  URL.revokeObjectURL(url);
}
