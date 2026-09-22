import { describe, expect, it } from "vitest";

import { formatPriceEntry, parseRupiah, priceEntryFromApi } from "./rupiah";

describe("formatPriceEntry", () => {
  it("groups digits as whole rupiah, left to right", () => {
    expect(formatPriceEntry("150000")).toBe("150.000");
    expect(formatPriceEntry("1000000")).toBe("1.000.000");
    expect(formatPriceEntry("15")).toBe("15");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * NO KEYSTROKE PRODUCES A `,00`, AND THIS IS NOW THE TILL'S CONTRACT TOO.
   *
   * The till used to have its own cents-first formatter, which put a comma and
   * two zeros nobody typed on every entry: `10000` showed as `100,00`. It is
   * deleted and the till entered here instead, so this file is where the
   * absence of the decimal mark is pinned for BOTH surfaces.
   *
   * Typed digit by digit, the way a field actually feeds the formatter — a
   * single call on the finished string would not catch a formatter that only
   * grew cents part-way through a run.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("never grows a decimal mark, however many digits are typed", () => {
    let shown = "";
    for (const digit of "1000000") {
      shown = formatPriceEntry(shown + digit);
      expect(shown, `a keystroke produced ${shown}`).not.toContain(",");
    }

    expect(shown).toBe("1.000.000");
  });

  /**
   * A comma is the DECIMAL MARK in id-ID, so what follows one is cents — and
   * cents are not enterable here. Without this, pasting `Rp 50.000,00` would
   * read as `5.000.000`: the box's own output turned into a 100x error.
   */
  it("discards a pasted cents part rather than reading it as rupiah", () => {
    expect(formatPriceEntry("Rp 50.000,00")).toBe("50.000");
    expect(formatPriceEntry("99,50")).toBe("99");
  });

  /** A free ticket is priced zero, so zero has to be expressible. */
  it("renders an explicit zero rather than an empty box", () => {
    expect(formatPriceEntry("0")).toBe("0");
    expect(formatPriceEntry("000")).toBe("0");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE BOX CAN BE CLEARED AGAIN, STATED WITHOUT NAMING THE DISPLAY FORM.
   *
   * It could not when zero rendered `0,00`: one backspace left `0,0`, whose
   * digits are `00`, which padded straight back to `0,00`. A box that had once
   * shown zero could never be emptied, so "not filled in" was unreachable from
   * "free" — and an operator who opened the wrong dialog was stuck with a price.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("can be backspaced from zero all the way to empty", () => {
    let shown = formatPriceEntry("0");
    for (let i = 0; i < 8 && shown !== ""; i++) {
      shown = formatPriceEntry(shown.slice(0, -1));
    }

    expect(shown).toBe("");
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

describe("priceEntryFromApi", () => {
  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * WHY THIS IS NOT `formatPriceEntry`.
   *
   * The API's decimal marks cents with a DOT; the keystroke formatter reads a
   * dot as thousands grouping, because that is what id-ID entry means by it.
   * Seeding a dialog through the keystroke formatter therefore reads
   * `"150000.00"` as eight digits and opens the box at `15.000.000`.
   *
   * The two only ever agreed by coincidence: back when entry was cents-first,
   * shifting those eight digits in from the right happened to land on
   * `150.000,00`. Dropping the cents breaks the coincidence, not the contract.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("reads the api's dot as a decimal mark, not as grouping", () => {
    expect(priceEntryFromApi("150000.00")).toBe("150.000");
    expect(priceEntryFromApi("1000000.00")).toBe("1.000.000");
  });

  it("opens a free item at zero rather than blank", () => {
    expect(priceEntryFromApi("0.00")).toBe("0");
  });

  /**
   * `NUMERIC(12, 2)` still stores cents and the API still accepts them, so a
   * stored price that HAS them is shown as it is rather than silently rounded
   * off by the act of opening a dialog. Entry is whole-rupiah; DISPLAY of a
   * value someone else wrote does not get to lose data.
   */
  it("shows cents a stored price actually has", () => {
    expect(priceEntryFromApi("99.50")).toBe("99,50");
    expect(priceEntryFromApi("99.05")).toBe("99,05");
  });

  it("leaves a missing price as an empty box", () => {
    expect(priceEntryFromApi("")).toBe("");
  });
});

describe("the round trip a price field depends on", () => {
  /**
   * Every one of these is a value the API can hand back for a ticket or package
   * price. Each must survive being displayed and read again as the SAME AMOUNT
   * — no longer as the same STRING: whole-rupiah display drops a `.00` the API
   * sent, so `"150000.00"` comes back as `"150000"`. Equal value, different
   * spelling, and the server owns the conversion either way.
   */
  it.each([["150000.00"], ["0.00"], ["1000000.00"]])(
    "survives api -> display -> api for %p",
    (api) => {
      const returned = parseRupiah(priceEntryFromApi(api));

      expect(returned).not.toBeNull();
      expect(Number(returned)).toBe(Number(api));
    },
  );

  /** A stored price WITH cents keeps them exactly, spelling included. */
  it("round-trips a price that has cents unchanged", () => {
    expect(parseRupiah(priceEntryFromApi("99.50"))).toBe("99.50");
  });

  it("reads an empty box as nothing, not as zero", () => {
    expect(parseRupiah(priceEntryFromApi(""))).toBeNull();
  });
});
