import type { StockStats } from "../shared/types.js";

interface ScoreBreakdown {
  score: number;
  why: string[];
}

/**
 * Rule-based strength score, 0-100. Missing indicators earn nothing.
 * The number is a ranking aid, not a prediction.
 */
export function scoreStock(stats: StockStats): ScoreBreakdown {
  let score = 0;
  const why: string[] = [];

  if (stats.sma20 !== undefined && stats.close > stats.sma20) {
    score += 10;
    why.push("above 20d avg");
  }

  if (stats.sma20 !== undefined && stats.sma50 !== undefined && stats.sma20 > stats.sma50) {
    score += 10;
    why.push("20d > 50d avg");
  }

  if (stats.sma200 !== undefined && stats.close > stats.sma200) {
    score += 10;
    why.push("above 200d avg");
  }

  const rsi = stats.rsi;
  if (rsi !== undefined) {
    if (rsi >= 55 && rsi <= 70) {
      score += 25;
      why.push(`RSI ${rsi}`);
    } else if ((rsi >= 50 && rsi < 55) || (rsi > 70 && rsi <= 75)) {
      score += 12;
      why.push(`RSI ${rsi}`);
    }
  }

  const fromHigh = stats.fromHigh20;
  if (fromHigh !== undefined) {
    if (fromHigh <= 1) {
      score += 20;
      why.push("at 20d high");
    } else if (fromHigh <= 3) {
      score += 10;
      why.push("near 20d high");
    }
  }

  const volX = stats.volX;
  if (volX !== undefined) {
    if (volX >= 1.5) {
      score += 15;
      why.push(`vol ${volX.toFixed(1)}x`);
    } else if (volX >= 1.2) {
      score += 8;
      why.push(`vol ${volX.toFixed(1)}x`);
    }
  }

  if (stats.chgPct >= 0.3 && stats.chgPct <= 3) {
    score += 10;
  } else if (stats.chgPct >= 0 && stats.chgPct < 0.3) {
    score += 4;
  } else if (stats.chgPct > 3) {
    score += 5;
    why.push("extended today");
  }

  return { score, why };
}
