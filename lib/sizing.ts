import type { Sizing, SizingLimit, TradeSettings } from "../shared/types.js";
import { CASH_BUFFER_PCT, MAX_POSITION_PCT } from "./config.js";
import { round2 } from "./indicators.js";

/**
 * Smallest of the four share-count limits; everything floored to whole shares.
 * A version-1 sizing rule, shown as a suggestion only.
 */
export function sizePosition(
  entry: number,
  riskPerShare: number,
  settings: TradeSettings,
): Sizing {
  const budget = settings.budget;
  const cap = (budget * (settings.maxPositionPct ?? MAX_POSITION_PCT)) / 100;
  const cash = (budget * (100 - (settings.cashBufferPct ?? CASH_BUFFER_PCT))) / 100;

  const limits: SizingLimit[] = [
    { name: "max loss", shares: Math.floor(settings.maxLossPerTrade / riskPerShare) },
    { name: "position cap", shares: Math.floor(cap / entry) },
    { name: "max order", shares: Math.floor(settings.maxOrder / entry) },
    { name: "cash", shares: Math.floor(cash / entry) },
  ];

  let qty = limits[0]!.shares;
  for (const limit of limits) if (limit.shares < qty) qty = limit.shares;
  qty = Math.max(0, qty);

  const bound = limits.find((limit) => limit.shares === qty)?.name ?? "max loss";
  const cost = round2(qty * entry);
  const maxLoss = round2(qty * riskPerShare);

  let refusal: string | null = null;
  if (qty < 1) {
    refusal =
      bound === "max loss"
        ? `one share risks ${riskPerShare.toFixed(2)} per share, more than the ${settings.maxLossPerTrade.toFixed(0)} max loss per trade`
        : `one share costs ${entry.toFixed(2)}, above the ${bound} limit`;
  }

  return { qty, boundBy: bound, cost, maxLoss, limits, refusal };
}
