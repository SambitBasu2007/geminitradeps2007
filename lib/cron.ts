import { timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Universe } from "../shared/types.js";
import { DEFAULT_UNIVERSE } from "./config.js";
import { catchError, fail, noStore } from "./http.js";
import { runReport, type ReportKind } from "./runReport.js";

/**
 * True only when `Authorization` is exactly `Bearer <CRON_SECRET>`.
 * Equal-length buffers keep timingSafeEqual from throwing.
 */
function cronAuthorized(req: VercelRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = req.headers.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== "string") return false;

  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const actual = Buffer.from(value, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Shared cron handler: GET, secret first, `?force=1` only after the secret check. */
export async function handleCron(
  kind: ReportKind,
  req: VercelRequest,
  res: VercelResponse,
  universe: Universe = DEFAULT_UNIVERSE,
): Promise<void> {
  noStore(res);

  if (req.method !== "GET") {
    fail(res, 405, "Method not allowed");
    return;
  }

  if (!cronAuthorized(req)) {
    fail(res, 401, "Unauthorized");
    return;
  }

  try {
    const startedAt = Date.now();
    const force = req.query.force === "1";
    const base = { force, now: Date.now() };
    const summary = await runReport(kind, universe === DEFAULT_UNIVERSE ? base : { ...base, universe });

    // Optional fallback for plans with too few schedules: run the Nifty 500
    // report in the same invocation, only when enough time remains.
    if (
      universe === DEFAULT_UNIVERSE &&
      process.env.RUN_500_WITH_50 === "true" &&
      Date.now() - startedAt < 150_000
    ) {
      try {
        await runReport(kind, { ...base, now: Date.now(), universe: "nifty500" });
      } catch (error) {
        console.error(error instanceof Error ? error.message : "Nifty 500 fallback failed");
      }
    }

    noStore(res);
    res.status(200).json(summary);
  } catch (error) {
    catchError(res, error);
  }
}
