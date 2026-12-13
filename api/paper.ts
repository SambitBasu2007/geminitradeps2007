import { randomUUID } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { PaperTrade, TradeCheckResult } from "../shared/types.js";
import { requireUser } from "../lib/auth.js";
import { serviceClient } from "../lib/db.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { PAPER_TRADES_PER_DAY, realisedLoss } from "../lib/paper.js";
import { istDate } from "../lib/time.js";

export const config = { maxDuration: 120 };

function bodyOf(req: VercelRequest): Record<string, unknown> {
  const raw = req.body as unknown;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
}

function numberSetting(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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

    const body = bodyOf(req);
    const checkId = typeof body.checkId === "string" ? body.checkId.trim() : "";
    if (!checkId || checkId.length > 64) {
      fail(res, 400, "Bad check id");
      return;
    }

    const client = serviceClient();
    const today = istDate(Date.now());

    const { data: checkRow, error: checkError } = await client
      .from("checks")
      .select("id,user_id,result")
      .eq("id", checkId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (checkError) console.error(checkError.message);
    const result = (checkRow as { result?: TradeCheckResult } | null)?.result;
    if (
      !result ||
      result.status !== "triggered" ||
      result.entry === undefined ||
      result.entryTs === undefined ||
      !result.plan ||
      !result.sizing ||
      result.sizing.qty < 1
    ) {
      fail(res, 400, "That check has no triggered entry to log");
      return;
    }

    const tradeDate = istDate(result.entryTs * 1000);
    if (tradeDate !== today) {
      fail(res, 400, "Only today's entry can be logged");
      return;
    }

    const { data: existing, error: existingError } = await client
      .from("paper_trades")
      .select("id")
      .eq("check_id", checkId)
      .maybeSingle();
    if (existingError) console.error(existingError.message);
    if (existing) {
      fail(res, 409, "That check is already in the journal");
      return;
    }

    const { data: trades, error: tradesError } = await client
      .from("paper_trades")
      .select("pnl,status,trade_date")
      .eq("user_id", user.id)
      .eq("trade_date", today);
    if (tradesError) console.error(tradesError.message);

    const todays = ((trades as PaperTrade[] | null) ?? []).filter(
      (trade) => trade.trade_date === today,
    );
    if (todays.length >= PAPER_TRADES_PER_DAY) {
      fail(res, 429, `Paper trades are limited to ${PAPER_TRADES_PER_DAY} a day`);
      return;
    }

    const { data: settingsRow, error: settingsError } = await client
      .from("settings")
      .select("max_daily_loss")
      .eq("user_id", user.id)
      .maybeSingle();
    if (settingsError) console.error(settingsError.message);

    const maxDailyLoss = numberSetting(
      (settingsRow as Record<string, unknown> | null)?.max_daily_loss,
      150,
    );
    if (realisedLoss(todays) >= maxDailyLoss) {
      fail(res, 409, "The daily paper loss limit is reached");
      return;
    }

    const trade: PaperTrade = {
      id: randomUUID(),
      user_id: user.id,
      check_id: checkId,
      symbol: result.symbol,
      trade_date: tradeDate,
      entry_ts: new Date(result.entryTs * 1000).toISOString(),
      entry: result.entry,
      stop: result.plan.stop,
      target: result.plan.target,
      qty: result.sizing.qty,
      status: "open",
      exit_price: null,
      pnl: null,
      created_at: new Date().toISOString(),
      settled_at: null,
    };

    const { error: insertError } = await client.from("paper_trades").insert(trade);
    if (insertError) throw new Error(insertError.message);

    res.status(201).json({ trade });
  } catch (error) {
    catchError(res, error);
  }
}
