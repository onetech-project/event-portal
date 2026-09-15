import { describe, expect, it } from "bun:test";

import { formatAmountEntry, formatPriceEntry, parseRupiah } from "./rupiah";

describe("formatAmountEntry", () => {
  it("shifts digits in from the right, card-terminal style", () => {
    expect(formatAmountEntry("1000000")).toBe("10.000,00");
    expect(formatAmountEntry("5")).toBe("0,05");
  });

  it("ignores everything that is not a digit, so a paste behaves like typing", () => {
    expect(formatAmountEntry("Rp 50.000,00")).toBe("50.000,00");
  });

  it("stays empty for empty input, so the placeholder shows", () => {
    expect(formatAmountEntry("")).toBe("");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE GAP THAT MADE `formatPriceEntry` NECESSARY, PINNED AS A FACT.
   *
   * This is not a defect in the till's formatter — stripping every leading zero
   * is what lets an operator clear a mis-keyed amount, and a till has no zero
   * sale to record. It IS the reason a price field cannot reuse it: free
   * registration is shipped and its ticket type is priced `0.00`.
   *
   * If this assertion ever fails because the till's formatter learned to render
   * zero, `formatPriceEntry` has become redundant and should go.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("cannot express zero, which is why the price entry point exists", () => {
    expect(formatAmountEntry("0.00")).toBe("");
    expect(parseRupiah(formatAmountEntry("0.00"))).toBeNull();
  });
});

describe("formatPriceEntry", () => {
  it("formats the same way for every non-zero amount", () => {
    expect(formatPriceEntry("1000000")).toBe("10.000,00");
    expect(formatPriceEntry("Rp 50.000,00")).toBe("50.000,00");
  });

  /** The whole reason this function exists. */
  it("renders an explicit zero rather than an empty box", () => {
    expect(formatPriceEntry("0.00")).toBe("0,00");
    expect(formatPriceEntry("0")).toBe("0,00");
    expect(formatPriceEntry("000")).toBe("0,00");
  });

  /**
   * "Not filled in yet" and "free" must stay distinguishable — reading a blank
   * box as zero is exactly what destroys that.
   */
  it("leaves an empty box empty", () => {
    expect(formatPriceEntry("")).toBe("");
    expect(formatPriceEntry("Rp")).toBe("");
  });
});

describe("the round trip a price field depends on", () => {
  /**
   * Every one of these is a value the API can hand back for a ticket or package
   * price. Each must survive being displayed and read again unchanged — `0.00`
   * included, which is the case that failed before `formatPriceEntry`.
   */
  it.each([["150000.00"], ["99.50"], ["0.00"], ["1000000.00"]])(
    "survives api -> display -> api for %p",
    (api) => {
      expect(parseRupiah(formatPriceEntry(api))).toBe(api);
    },
  );

  it("reads an empty box as nothing, not as zero", () => {
    expect(parseRupiah(formatPriceEntry(""))).toBeNull();
  });
});
