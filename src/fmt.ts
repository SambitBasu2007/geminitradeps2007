const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** Rupees, Indian grouping. */
export function rupee(n: number): string {
  return Number.isFinite(n) ? inr.format(n) : "n/a";
}

/** Rupees for .NS/.BO symbols, dollars otherwise. */
export function price(symbol: string, n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  return /\.(NS|BO)$/i.test(symbol) ? rupee(n) : `$${n.toFixed(2)}`;
}

/** Signed percentage with two decimals, e.g. +1.20% or -0.80%. */
export function pct(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  const sign = n >= 0 ? "+" : "-";
  return `${sign}${Math.abs(n).toFixed(2)}%`;
}

/** 2026-12-10 becomes 10 Dec 2026. */
export function dateLabel(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** 2026-12-10 becomes 10 Dec. */
export function shortDate(dateStr: string): string {
  return dateLabel(dateStr).replace(/\s+\d{4}$/, "");
}

/** An ISO timestamp as an IST clock time, e.g. 08:12 IST. */
export function timeIst(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return `${clock} IST`;
}

/** TCS.NS becomes TCS. */
export function shortSymbol(symbol: string): string {
  return symbol.replace(/\.(NS|BO)$/i, "");
}

/** CSS class for a signed number. */
export function signClass(n: number): string {
  if (n > 0) return "up";
  if (n < 0) return "down";
  return "";
}

/** A probability from 0-1 as a percentage, e.g. 52.3%. */
export function prob(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  return `${(n * 100).toFixed(1)}%`;
}

/** A plain level with two decimals and Indian grouping. */
export function level(n: number): string {
  if (!Number.isFinite(n)) return "n/a";
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
