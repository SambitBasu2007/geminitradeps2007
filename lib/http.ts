import type { VercelResponse } from "@vercel/node";
import { ConfigError } from "./db.js";

/** Every API response is uncached. */
export function noStore(res: VercelResponse): void {
  res.setHeader("Cache-Control", "no-store");
}

/** Short JSON error with the given status. */
export function fail(res: VercelResponse, status: number, message: string): void {
  noStore(res);
  res.status(status).json({ error: message });
}

/**
 * Last resort for a thrown error: log only its message and answer 500 without
 * a stack trace or any secret. Configuration mistakes get a stable message.
 */
export function catchError(res: VercelResponse, error: unknown): void {
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(message);
  fail(res, 500, error instanceof ConfigError ? "Server not configured" : "Server error");
}
