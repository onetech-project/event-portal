/**
 * Rupiah entry, shared by the till and by the ticket and package price fields.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THIS MOVED OUT OF `schema/points/transaction.ts` SO TWO SURFACES COULD SHARE
 * IT WITHOUT ONE IMPORTING THE OTHER.
 *
 * The formatting is the till's and always was: every digit shifts in from the
 * right, card-terminal style, so `1000000` reads as `10.000,00` as it is typed.
 * There is no decimal key, so there is no decimal to mis-key — the 100x slip a
 * stray comma produces cannot happen. That is why the event forms wanted it.
 *
 * WHAT DID NOT COME WITH IT IS `amountProblem`. It refuses ZERO — "Enter an
 * amount greater than zero" — which is correct for a sale and wrong for a
 * price: a free ticket is a shipped product concept, and its ticket type is
 * priced 0.00. Reusing that refusal would have made every free ticket
 * unsaveable.
 * ═════════════════════════════════════════════════════════════════════════════
 */

/**
 * Formats keystrokes the way a card terminal does: every digit shifts in from
 * the right, so `1000000` becomes `10.000,00`.
 *
 * Everything that is not a digit is discarded, so pasting `Rp 50.000,00`
 * behaves the same as typing it. Empty input stays empty rather than becoming
 * `0,00`, so the field can show its placeholder.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT CANNOT EXPRESS ZERO, AND THAT IS DELIBERATE FOR A TILL.
 *
 * ALL leading zeros go, not just the ones before another digit — and that is
 * what lets the field be emptied. Backspacing `0,05` leaves `0,0`, whose digits
 * are `00`; keeping one of them would pad straight back to `0,00`, so the box
 * could never be cleared once anything had been typed. An operator who mis-keys
 * an amount has to be able to start again.
 *
 * A till has no zero sale to record. A PRICE does — see `formatPriceEntry`.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function formatAmountEntry(raw: string): string {
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits === "") return "";
  return withCents(digits);
}

/**
 * The same formatting, for a field where ZERO IS A REAL VALUE (spec 027
 * FR-246, FR-249).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE TILL'S VERSION COULD NOT JUST BE REUSED.
 *
 * Free registration is shipped and its ticket type is priced `0.00`. Measured
 * on the till's formatter: `"150000.00"` and `"99.50"` round-trip cleanly, but
 * `"0.00"` becomes `""` and parses back to `null` — so a free ticket would open
 * with a BLANK price box and then be refused on save, and the ticket could not
 * be edited at all until someone invented a price for it.
 *
 * So all-zero digits collapse to `0,00` instead of to nothing. An EMPTY string
 * still yields an empty box: "not filled in yet" and "free" have to stay
 * distinguishable, which is exactly what reading a blank box as zero would
 * destroy.
 *
 * The cost, stated: once the box shows `0,00` it cannot be backspaced to empty
 * again — the digits are all zeros either way. Typing over it still works
 * (`0,00` then `5` gives `0,05`), and an empty price is refused by the schema
 * anyway, so empty is never a valid end state for this field.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function formatPriceEntry(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits === "") return "";
  const trimmed = digits.replace(/^0+/, "");
  // All zeros is a real price, not an empty box.
  return withCents(trimmed === "" ? "0" : trimmed);
}

/** Digits, right-aligned into `<grouped whole>,<cents>`. */
function withCents(digits: string): string {
  // Held as a STRING, never a number: rupiah amounts run past what a float
  // represents exactly, and a till is the last place to discover that.
  const padded = digits.padStart(3, "0");
  return `${groupThousands(padded.slice(0, -2))},${padded.slice(-2)}`;
}

/** `1234567` to `1.234.567`, the Indonesian grouping. */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Reads what was typed into an amount or price box.
 *
 * Accepts the dot grouping id-ID money is written with ("50.000"), a bare
 * number, and a comma decimal ("50000,50"). Returns null for anything else,
 * which the caller renders as "enter an amount" rather than as a zero — a till
 * that silently reads an unparseable entry as nothing is a till that records
 * free drinks.
 *
 * Returned as a STRING in the API's own decimal form, never as a JavaScript
 * number: an exact-arithmetic server is the wrong place to send a binary float.
 */
export function parseRupiah(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;

  // Dots group thousands here; a comma is the decimal mark.
  const normalised = trimmed.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return null;

  return normalised;
}
