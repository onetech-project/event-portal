import { describe, expect, it } from "vitest";

import {
  PROOF_MAX_BYTES,
  amountIsReady,
  amountProblem,
  compareDecimal,
  formatRupiah,
  parseRupiah,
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

/*
 * `meetsMinimum`'s tests were HERE and are gone with it (FR-068, FR-079,
 * withdrawn). It compared a parsed amount against the event's floor; there is no
 * floor.
 *
 * `compareDecimal` outlives it and keeps its own coverage, because it is still
 * how `amountProblem` refuses a zero — and its reason for existing is unchanged.
 */
describe("compareDecimal", () => {
  /**
   * The reason this is not `Number(a) >= Number(b)`.
   *
   * Lexicographic comparison of unequal-length digit strings gets this wrong —
   * "9999" > "10000" as text — and a naive numeric one loses exactness on the
   * decimals the API is entitled to send.
   */
  it("compares by magnitude, not by text length", () => {
    expect(compareDecimal("9999", "10000")).toBe(-1);
    expect(compareDecimal("100000", "99999")).toBe(1);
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
    expect(amountProblem("")).toBeNull();
    expect(amountIsReady("")).toBe(false);
  });

  /*
   * INVERTED (FR-068, FR-079 withdrawn). This asserted that Rp5.000 was refused
   * against a Rp10.000 floor and that the message named the floor.
   *
   * There is no floor. A small sale is ACCEPTED and priced by the tenant rule;
   * if it earns nothing it is still recorded, with a zero-delta ledger entry
   * (FR-087). Keeping the old assertion would have kept a refusal alive in the
   * only place an operator would meet it.
   */
  it("admits any positive amount, however small", () => {
    expect(amountProblem("1")).toBeNull();
    expect(amountIsReady("1")).toBe(true);
    expect(amountProblem("5000")).toBeNull();
    expect(amountIsReady("5.000")).toBe(true);
  });

  // What DOES remain is malformed input. Zero is refused here as it is by the
  // API — as a data-validity rule, not as a business floor.
  it("refuses zero", () => {
    expect(amountProblem("0")).toBe("Enter an amount greater than zero.");
    expect(amountIsReady("0")).toBe(false);
    expect(amountProblem("0,00")).toBe("Enter an amount greater than zero.");
  });

  it("explains an entry it cannot read", () => {
    expect(amountProblem("fifty thousand")).toMatch(/like 50\.000/);
  });
});
