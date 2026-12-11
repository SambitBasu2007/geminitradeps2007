import { timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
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
    const force = req.query.force === "1";
    const summary = await runReport(kind, { force, now: Date.now() });
    noStore(res);
    res.status(200).json(summary);
  } catch (error) {
    catchError(res, error);
  }
}
