import { randomUUID } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { TradeSettings } from "../shared/types.js";
import { loadAppSettings } from "../lib/appSettings.js";
import { requireUser } from "../lib/auth.js";
import { IN } from "../lib/config.js";
import { serviceClient } from "../lib/db.js";
import { generateText } from "../lib/gemini.js";
import { catchError, fail, noStore } from "../lib/http.js";
import { buildPrompt, compactExplain } from "../lib/prompts.js";
import { tradeCheck } from "../lib/tradeCheck.js";
import { countToday, limits, logUsage } from "../lib/usage.js";
import { fetchChart } from "../lib/yahoo.js";

export const config = { maxDuration: 120 };

const SYMBOL_RE = /^[A-Za-z0-9.^&-]{1,20}$/;
const STOP_RULES = new Set(["or-mid", "or-low"]);
const TARGETS = new Set([1, 1.5, 2]);
const REPLAYS = new Set([1_000, 5_000, 10_000]);

interface CheckSettings extends TradeSettings {
  defaultStop: "or-mid" | "or-low";
  defaultTarget: number;
  defaultReplays: number;
}

const DEFAULT_SETTINGS: CheckSettings = {
  budget: 5_000,
  maxLossPerTrade: 50,
  maxDailyLoss: 150,
  maxOrder: 4_000,
  cashBufferPct: 10,
  maxPositionPct: 75,
  minRewardRisk: 1,
  defaultStop: "or-mid",
  defaultTarget: 2,
  defaultReplays: 10_000,
};

function bodyOf(req: VercelRequest): Record<string, unknown> {
  const raw = req.body as unknown;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
}

/** Upper-case and add `.NS` only when the symbol is a plain Indian ticker. */
function normaliseSymbol(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!SYMBOL_RE.test(value)) return null;

  const upper = value.toUpperCase();
  if (upper.includes(".") || upper.startsWith("^")) return upper;
  return `${upper}.NS`;
}

function numberSetting(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function rangedSetting(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isFinite(parsed) &&
    parsed >= minimum &&
    parsed <= maximum
    ? parsed
    : fallback;
}

function settingsFrom(row: Record<string, unknown> | null): CheckSettings {
  if (!row) return DEFAULT_SETTINGS;

  const stop = row.default_stop;
  const target = Number(row.default_target);
  const replays = Number(row.default_replays);

  return {
    budget: numberSetting(row.budget, DEFAULT_SETTINGS.budget),
    maxLossPerTrade: numberSetting(row.max_loss_per_trade, DEFAULT_SETTINGS.maxLossPerTrade),
    maxDailyLoss: numberSetting(row.max_daily_loss, DEFAULT_SETTINGS.maxDailyLoss),
    maxOrder: numberSetting(row.max_order, DEFAULT_SETTINGS.maxOrder),
    cashBufferPct: rangedSetting(
      row.cash_buffer_pct,
      DEFAULT_SETTINGS.cashBufferPct!,
      0,
      50,
    ),
    maxPositionPct: rangedSetting(
      row.max_position_pct,
      DEFAULT_SETTINGS.maxPositionPct!,
      10,
      100,
    ),
    minRewardRisk: rangedSetting(
      row.min_reward_risk,
      DEFAULT_SETTINGS.minRewardRisk!,
      0.5,
      5,
    ),
    defaultStop: stop === "or-low" ? "or-low" : "or-mid",
    defaultTarget: TARGETS.has(target) ? target : DEFAULT_SETTINGS.defaultTarget,
    defaultReplays: REPLAYS.has(replays) ? replays : DEFAULT_SETTINGS.defaultReplays,
  };
}

function remaining(limit: number, used: number): number {
  return Math.max(0, limit - used);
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
    const symbol = normaliseSymbol(body.symbol);
    if (!symbol) {
      fail(res, 400, "Bad symbol");
      return;
    }

    const client = serviceClient();
    const { data: savedRow, error: settingsError } = await client
      .from("settings")
      .select(
        "budget,max_loss_per_trade,max_daily_loss,max_order,default_stop,default_target," +
          "default_replays,cash_buffer_pct,max_position_pct,min_reward_risk",
      )
      .eq("user_id", user.id)
      .maybeSingle();

    if (settingsError) console.error(settingsError.message);
    const settings = settingsFrom((savedRow as Record<string, unknown> | null) ?? null);

    const stop = body.stop === undefined ? settings.defaultStop : body.stop;
    if (typeof stop !== "string" || !STOP_RULES.has(stop)) {
      fail(res, 400, "Bad stop rule");
      return;
    }

    const target = body.target === undefined ? settings.defaultTarget : Number(body.target);
    if (!TARGETS.has(target)) {
      fail(res, 400, "Bad target");
      return;
    }

    const replays =
      body.replays === undefined ? settings.defaultReplays : Number(body.replays);
    if (!REPLAYS.has(replays)) {
      fail(res, 400, "Bad replay count");
      return;
    }

    const app = await loadAppSettings(client);
    const daily = limits(app.explainLimitPerDay);
    const [checkUsed, explainUsed] = await Promise.all([
      countToday(client, user.id, "check"),
      countToday(client, user.id, "explain"),
    ]);

    if (checkUsed >= daily.check) {
      noStore(res);
      res.status(429).json({
        error: "Daily check limit reached",
        quota: { checkLeft: 0, explainLeft: remaining(daily.explain, explainUsed) },
      });
      return;
    }

    const chart = await fetchChart(symbol, { range: "60d", interval: "5m" });
    if (!chart.ok && /^HTTP 404$|not found|no data/i.test(chart.error)) {
      fail(res, 404, `No stock found for ${symbol}. Check the spelling.`);
      return;
    }
    if (!chart.ok) {
      fail(res, 502, "Yahoo Finance unavailable");
      return;
    }

    const check = tradeCheck({
      chart: chart.data,
      nowMs: Date.now(),
      spec: IN,
      settings,
      stop: stop as "or-mid" | "or-low",
      targetR: target,
      replays,
      seed: Math.floor(Math.random() * 1_000_000_000),
    });

    let aiText: string | null = null;
    let aiError: string | null = null;
    let explainCount = explainUsed;

    if (body.explain === true) {
      if (!app.aiEnabled) {
        aiError = "AI is turned off";
      } else if (explainUsed >= daily.explain) {
        aiError = "daily explain limit reached";
      } else {
        const answer = await generateText(buildPrompt("explain", compactExplain(check)));
        if (answer.ok) {
          aiText = answer.data;
          explainCount += 1;
          await logUsage(client, user.id, "explain");
        } else {
          aiError = answer.error;
        }
      }
    }

    await logUsage(client, user.id, "check");
    const checkId = randomUUID();
    const { error: insertError } = await client.from("checks").insert({
      id: checkId,
      user_id: user.id,
      symbol,
      result: check,
      ai_text: aiText,
    });
    if (insertError) throw new Error(insertError.message);

    res.status(200).json({
      checkId,
      result: check,
      aiText,
      aiError,
      quota: {
        checkLeft: remaining(daily.check, checkUsed + 1),
        explainLeft: remaining(daily.explain, explainCount),
      },
    });
  } catch (error) {
    catchError(res, error);
  }
}
