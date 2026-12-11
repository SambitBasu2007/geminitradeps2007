/** Small helpers for reading server-only environment variables. */

/** Integer env var with a fallback; empty or invalid values use the fallback. */
export function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.floor(value);
}

/** How many days of reports, checks and usage to keep (3-60, default 14). */
export function retentionDays(): number {
  const value = intEnv("RETENTION_DAYS", 14);
  return Math.min(60, Math.max(3, value));
}

/** True only when both Gemini variables are present; their values never leave the server. */
export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL);
}
