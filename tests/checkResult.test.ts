import { describe, expect, it } from "vitest";
import { savedCheckWhen } from "../src/views/checkResult.js";

describe("savedCheckWhen", () => {
  it("uses the IST date when UTC is still on the previous day", () => {
    expect(savedCheckWhen("2026-12-10T20:00:00.000Z")).toBe("11 Dec 2026, 01:30 IST");
  });

  it("keeps the same date during market hours", () => {
    expect(savedCheckWhen("2026-12-10T04:42:00.000Z")).toBe("10 Dec 2026, 10:12 IST");
  });
});
