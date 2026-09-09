import { describe, expect, it } from "bun:test";

import {
  PROOF_MAX_BYTES,
  amountIsReady,
  amountProblem,
  compareDecimal,
  formatRupiah,
  meetsMinimum,
  parseRupiah,
  formatAmountEntry,
  proofRejection,
} from "./transaction";

describe("parseRupiah", () => {
  it("reads the dot grouping money is written with here", () => {
    expect(parseRupiah("50.000")).toBe("50000");
    expect(parseRupiah("1.250.000")).toBe("1250000");
  });

  it("reads a bare number and a comma decimal", () => {
    expect(parseRupiah("50000")).toBe("50000");
    expect(parseRupiah("50000,50")).toBe("50000.50");
  });

  // A till that reads an unparseable entry as zero records free drinks.
  it("refuses anything it cannot read, rather than assuming zero", () => {
    for (const bad of [
      "",
      "   ",
      "abc",
      "-5000",
      "50,000,00",
      "5e4",
      "50.00.0.0.0.x",
    ]) {
      expect(parseRupiah(bad)).toBeNull();
    }
  });
});

describe("meetsMinimum", () => {
  it("admits an amount at or above the floor", () => {
    expect(meetsMinimum("10000", "10000")).toBe(true);
    expect(meetsMinimum("10001", "10000")).toBe(true);
  });

  it("refuses one below it", () => {
    expect(meetsMinimum("9999", "10000")).toBe(false);
  });

  /**
   * The reason this is not `Number(a) >= Number(b)`.
   *
   * Lexicographic comparison of unequal-length digit strings gets this wrong —
   * "9999" > "10000" as text — and a naive numeric one loses exactness on the
   * decimals the API is entitled to send. Both failure modes point the same
   * way: a sale under the floor let through at the counter.
   */
  it("compares by magnitude, not by text length", () => {
    expect(meetsMinimum("9999", "10000")).toBe(false);
    expect(meetsMinimum("100000", "99999")).toBe(true);
    expect(compareDecimal("10000.00", "10000")).toBe(0);
    expect(compareDecimal("10000.01", "10000")).toBe(1);
    expect(compareDecimal("9999.99", "10000")).toBe(-1);
  });
});

describe("formatRupiah", () => {
  // FR-083 writes the dialog as "Rp[amount]" — the prefix against the digits.
  it("puts the prefix against the digits, dot-grouped", () => {
    expect(formatRupiah("50000")).toBe("Rp50.000");
    expect(formatRupiah("1250000")).toBe("Rp1.250.000");
  });
});

describe("proofRejection", () => {
  const jpg = { name: "proof.jpg", type: "image/jpeg", size: 1024 };

  it("accepts a JPEG and a PNG within the limit", () => {
    expect(proofRejection(jpg)).toBeNull();
    expect(proofRejection({ ...jpg, type: "image/png" })).toBeNull();
  });

  it("names the type when the file is the wrong kind", () => {
    expect(proofRejection({ ...jpg, type: "application/pdf" })).toMatch(
      /JPG, JPEG or PNG/,
    );
  });

  /**
   * `image/*` would admit this, which is why the list is equality.
   *
   * An SVG is a scriptable document. Stored in the proof bucket and opened by
   * a member of staff, it is a stored XSS with a staff session behind it.
   */
  it("refuses SVG, which a prefix check would admit", () => {
    expect(proofRejection({ ...jpg, type: "image/svg+xml" })).not.toBeNull();
  });

  it("names the size when the file is too large", () => {
    const message = proofRejection({ ...jpg, size: PROOF_MAX_BYTES + 1 });
    expect(message).toMatch(/5 MB/);
    // The operator is told what THIS file weighs, so they pick another rather
    // than retaking the same photo.
    expect(message).toMatch(/5\.0 MB/);
  });

  it("admits a file exactly at the limit", () => {
    expect(proofRejection({ ...jpg, size: PROOF_MAX_BYTES })).toBeNull();
  });

  it("refuses an empty file", () => {
    expect(proofRejection({ ...jpg, size: 0 })).toMatch(/empty/i);
  });
});

describe("amountProblem", () => {
  // Nothing typed yet is not an error — scolding an empty box on first render
  // is how a form teaches an operator to ignore it.
  it("says nothing about an untouched field", () => {
    expect(amountProblem("", "10000")).toBeNull();
    expect(amountIsReady("", "10000")).toBe(false);
  });

  it("names the floor while the amount is below it", () => {
    expect(amountProblem("5000", "10000")).toBe(
      "The minimum sale is Rp10.000.",
    );
    expect(amountIsReady("5000", "10000")).toBe(false);
  });

  it("clears once the amount reaches the floor", () => {
    expect(amountProblem("10000", "10000")).toBeNull();
    expect(amountIsReady("10.000", "10000")).toBe(true);
  });

  it("explains an entry it cannot read", () => {
    expect(amountProblem("fifty thousand", "10000")).toMatch(/like 50\.000/);
  });
});

describe("formatAmountEntry", () => {
  /**
   * The cents-first contract: digits shift in from the right, exactly as a card
   * terminal does. There is no decimal key, so there is no decimal to mis-key.
   */
  it("shifts digits in from the right", () => {
    expect(formatAmountEntry("1")).toBe("0,01");
    expect(formatAmountEntry("12")).toBe("0,12");
    expect(formatAmountEntry("123")).toBe("1,23");
    expect(formatAmountEntry("1000000")).toBe("10.000,00");
  });

  it("groups thousands the Indonesian way", () => {
    expect(formatAmountEntry("500000")).toBe("5.000,00");
    expect(formatAmountEntry("123456789")).toBe("1.234.567,89");
  });

  it("ignores everything that is not a digit, so a paste behaves", () => {
    expect(formatAmountEntry("Rp 50.000,00")).toBe("50.000,00");
    expect(formatAmountEntry("50a0b0c0")).toBe("500,00");
  });

  it("stays empty rather than becoming 0,00", () => {
    // Otherwise the field can never show its placeholder, and an operator who
    // clears it to start again is looking at a value they did not enter.
    expect(formatAmountEntry("")).toBe("");
    expect(formatAmountEntry("abc")).toBe("");
  });

  it("drops leading zeros a backspace would otherwise strand", () => {
    expect(formatAmountEntry("0001000")).toBe("10,00");
  });

  /**
   * The field has to be clearable.
   *
   * Backspacing `0,05` leaves `0,0`, whose digits are `00`. Padding that back
   * up produced `0,00` and the box could never be emptied once anything had
   * been typed — an operator who mis-keyed an amount was stuck with a zero they
   * could not remove. Required is enforced by `amountProblem`, not by refusing
   * to let the field go empty.
   */
  it("empties as the last digits are deleted", () => {
    expect(formatAmountEntry("0,0")).toBe("");
    expect(formatAmountEntry("0,00")).toBe("");
    expect(formatAmountEntry("0")).toBe("");
    expect(formatAmountEntry("000")).toBe("");
  });

  it("still reaches every value on the way back up", () => {
    expect(formatAmountEntry("5")).toBe("0,05");
    expect(formatAmountEntry("0,05")).toBe("0,05");
    expect(formatAmountEntry("0,051")).toBe("0,51");
  });

  /**
   * The round trip that matters: whatever this produces must be something
   * `parseRupiah` accepts, or the field would format an amount the form then
   * refuses to submit.
   */
  it("produces only what parseRupiah accepts", () => {
    for (const raw of ["1", "123", "1000000", "999999999"]) {
      const shown = formatAmountEntry(raw);
      expect(
        parseRupiah(shown),
        `parseRupiah rejected ${shown}`,
      ).not.toBeNull();
    }
    expect(parseRupiah(formatAmountEntry("1000000"))).toBe("10000.00");
  });
});
