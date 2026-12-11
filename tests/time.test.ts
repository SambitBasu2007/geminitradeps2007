import { describe, expect, it } from "vitest";
import { hhmm, isWeekend, istDate, istDayStartMs, istMinutes, localParts } from "../lib/time.js";

const IST = 19_800;

describe("localParts", () => {
  it("applies the offset to the date and minutes", () => {
    expect(localParts(0, IST)).toEqual({ date: "1970-01-01", minutes: 330 });
  });

  it("handles offsets west of UTC", () => {
    expect(localParts(0, -14_400)).toEqual({ date: "1969-12-31", minutes: 1200 });
  });
});

describe("IST helpers", () => {
  it("format the date, minutes and day start", () => {
    const now = Date.UTC(2026, 9, 19, 10, 0, 0);

    expect(istDate(now)).toBe("2026-10-19");
    expect(istMinutes(now)).toBe(930);
    expect(istDayStartMs(now)).toBe(Date.UTC(2026, 9, 18, 18, 30, 0));
  });

  it("detect the weekend", () => {
    expect(isWeekend("2026-10-18")).toBe(true);
    expect(isWeekend("2026-10-19")).toBe(false);
    expect(isWeekend("not-a-date")).toBe(false);
  });
});

describe("hhmm", () => {
  it("renders minutes since midnight", () => {
    expect(hhmm(555)).toBe("09:15");
    expect(hhmm(0)).toBe("00:00");
    expect(hhmm(1440)).toBe("00:00");
  });
});
