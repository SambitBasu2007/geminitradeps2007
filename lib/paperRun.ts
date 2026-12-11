import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaperTrade } from "../shared/types.js";
import { fetchChart } from "./yahoo.js";
import { settlePaperTrade, voidIfStale, type PaperPosition } from "./paper.js";

interface SettleSummary {
  settled: number;
  voided: number;
  skipped: number;
}

function positionOf(trade: PaperTrade): PaperPosition {
  return {
    tradeDate: trade.trade_date,
    entryTs: Math.floor(Date.parse(trade.entry_ts) / 1000),
    entry: trade.entry,
    stop: trade.stop,
    target: trade.target,
    qty: trade.qty,
  };
}

/**
 * Settle every open paper trade from today or earlier. Called after the
 * evening report. A symbol whose bars cannot be fetched is left open and tried
 * again on the next run; older trades are voided rather than carried forward.
 * Never throws: each failure is logged and the rest continue.
 */
export async function settleOpenPaperTrades(
  client: SupabaseClient,
  today: string,
): Promise<SettleSummary> {
  const summary: SettleSummary = { settled: 0, voided: 0, skipped: 0 };

  const { data, error } = await client
    .from("paper_trades")
    .select("*")
    .eq("status", "open");

  if (error) {
    console.error(error.message);
    return summary;
  }

  const open = ((data as PaperTrade[] | null) ?? []).filter(
    (trade) => trade.status === "open" && trade.trade_date <= today,
  );
  const symbols = [...new Set(open.map((trade) => trade.symbol))];
  const charts = new Map<string, Awaited<ReturnType<typeof fetchChart>>>();

  for (const symbol of symbols) {
    if (!open.some((trade) => trade.symbol === symbol && trade.trade_date === today)) continue;
    charts.set(symbol, await fetchChart(symbol, { range: "5d", interval: "5m" }));
  }

  for (const trade of open) {
    const position = positionOf(trade);
    const stale = voidIfStale(position, today);
    const chart = charts.get(trade.symbol);
    const settlement =
      stale ??
      (chart?.ok ? settlePaperTrade(position, chart.data.bars, chart.data.gmtoffset) : null);

    if (!settlement) {
      summary.skipped += 1;
      continue;
    }

    const { error: updateError } = await client
      .from("paper_trades")
      .update({
        status: settlement.status,
        exit_price: settlement.exitPrice,
        pnl: settlement.pnl,
        settled_at: new Date().toISOString(),
      })
      .eq("id", trade.id);

    if (updateError) {
      console.error(updateError.message);
      summary.skipped += 1;
      continue;
    }

    if (settlement.status === "void") summary.voided += 1;
    else summary.settled += 1;
  }

  return summary;
}
