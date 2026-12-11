/**
 * Time helpers. India is a fixed offset of +05:30 with no daylight saving, so
 * every calculation is plain epoch arithmetic with an explicit offset in
 * seconds; no time-zone library is involved. For generality the offset is a
 * parameter (Yahoo reports it per chart as meta.gmtoffset).
 */

export const IST_OFFSET_SEC = 19_800;

const DAY_SEC = 86_400;
const DAY_MS = 86_400_000;

/**
 * Clock helper. Market maths lives in pure functions that take `now` as a
 * parameter; this module only supplies the current instant to entry points.
 */
export function nowIso(): string {
  return new Date().toISOString();
}

interface LocalParts {
  /** Local calendar date as YYYY-MM-DD. */
  date: string;
  /** Minutes since local midnight (0-1439). */
  minutes: number;
}

export function localParts(epochSec: number, offsetSec: number): LocalParts {
  const local = Math.floor(epochSec) + offsetSec;
  const date = new Date(local * 1000).toISOString().slice(0, 10);
  const minutes = Math.floor((((local % DAY_SEC) + DAY_SEC) % DAY_SEC) / 60);
  return { date, minutes };
}

/** Local date of `nowMs` at the fixed IST offset. */
export function istDate(nowMs: number): string {
  return localParts(Math.floor(nowMs / 1000), IST_OFFSET_SEC).date;
}

/** Minutes since IST midnight for `nowMs`. */
export function istMinutes(nowMs: number): number {
  return localParts(Math.floor(nowMs / 1000), IST_OFFSET_SEC).minutes;
}

/** Epoch milliseconds of the IST midnight that starts the day containing `nowMs`. */
export function istDayStartMs(nowMs: number): number {
  const offsetMs = IST_OFFSET_SEC * 1000;
  return Math.floor((nowMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
}

/** True for Saturday and Sunday. */
export function isWeekend(dateStr: string): boolean {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

/** Minutes since midnight rendered as HH:MM. */
export function hhmm(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}
