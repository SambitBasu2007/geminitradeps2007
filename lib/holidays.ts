import { NSE_HOLIDAYS } from "./holidaysData.js";
import { istDate, isWeekend } from "./time.js";

/** False on Saturdays, Sundays and dates in the NSE holiday list. */
export function isTradingDay(dateStr: string): boolean {
  if (isWeekend(dateStr)) return false;
  return !NSE_HOLIDAYS.includes(dateStr);
}

/** True only when the list contains at least one holiday today or later. */
export function holidaysConfigured(today: string = istDate(Date.now())): boolean {
  return NSE_HOLIDAYS.some((date) => date >= today);
}
