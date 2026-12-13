import { describe, expect, it } from "vitest";
import { symbolsFromCsv } from "../scripts/make-nifty500.mjs";

describe("Nifty 500 CSV tooling", () => {
  it("handles BOM, quoted fields, duplicates, and rejected symbols", () => {
    const csv =
      "\uFEFFCompany Name,Industry,Symbol,Series,ISIN Code\r\n" +
      '"Example, Limited",Technology," tcs ",EQ,IN0000000001\r\n' +
      "Second Company,Finance,TCS,EQ,IN0000000002\r\n" +
      "Bad Company,Other,BAD!,EQ,IN0000000003\r\n";

    expect(symbolsFromCsv(csv)).toEqual({
      symbols: ["TCS.NS"],
      rejected: ["BAD!"],
    });
  });
});
