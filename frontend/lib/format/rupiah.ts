/**
 * Rupiah entry, shared by the till and by the ticket and package price fields.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THIS MOVED OUT OF `schema/points/transaction.ts` SO TWO SURFACES COULD SHARE
 * IT WITHOUT ONE IMPORTING THE OTHER.
 *
 * WHAT DID NOT COME WITH IT IS `amountProblem`. It refuses ZERO — "Enter an
 * amount greater than zero" — which is correct for a sale and wrong for a
 * price: a free ticket is a shipped product concept, and its ticket type is
 * priced 0.00. Reusing that refusal would have made every free ticket
 * unsaveable.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * `formatAmountEntry` IS GONE, AND WITH IT THE LAST `,00` IN THE PRODUCT.
 *
 * It formatted the till card-terminal style: every digit shifted in from the
 * right, so `1000000` read as `10.000,00` and the last two places were a comma
 * and two zeros nobody had typed. Nothing on that counter has cents. Sales are
 * whole rupiah, `formatCurrency` has displayed them that way since spec 015,
 * the price boxes joined it in spec 027, and the confirmation dialog beside the
 * till's own field already said `Rp50.000` — the entry box was the one surface
 * left spelling the same number a different way.
 *
 * `formatPriceEntry` below now serves both, and the property that justified the
 * cents survives the move: digits still arrive one at a time through a
 * formatter, so there is no decimal key to mis-key and the 100x slip a stray
 * comma produces still cannot be made.
 * ═════════════════════════════════════════════════════════════════════════════
 */

/**
 * An amount in WHOLE RUPIAH — a till sale, a ticket price, a package price
 * (spec 027 FR-246, FR-249).
 *
 * Digits go in left to right, so `150000` reads as `150.000` as it is typed,
 * and everything that is not a digit is discarded — pasting `Rp 50.000` behaves
 * the same as typing it. Empty input stays empty rather than becoming `0`, so
 * the field can show its placeholder.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ZERO IS EXPRESSIBLE, AND IT IS WHAT MAKES THE BOX CLEARABLE.
 *
 * Free registration is shipped and its ticket type is priced `0.00`, so all-zero
 * digits collapse to `0` rather than to nothing — otherwise every free ticket
 * would open blank and then refuse to save.
 *
 * A lone `0` also has exactly one digit, so one backspace empties the box. The
 * cents-first formatter this replaced could not manage that: a backspace on
 * `0,00` left `0,0`, whose digits are `00`, which padded straight back — a box
 * that had shown zero once could never be cleared, and an operator who mis-keyed
 * an amount was pinned to it.
 *
 * An EMPTY string still yields an empty box: "not filled in yet" and "free"
 * have to stay distinguishable, which is exactly what reading a blank box as
 * zero would destroy. `priceString` refuses the blank one, and the till's
 * `amountProblem` refuses the zero.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function formatPriceEntry(raw: string): string {
  // A comma is the DECIMAL MARK in id-ID and cents are not enterable here, so
  // what follows one is DISCARDED rather than promoted to rupiah. Without this,
  // pasting `Rp 50.000,00` would read as `5.000.000` — the field's own output
  // fed back in as a 100x error.
  const digits = raw.split(",")[0].replace(/\D/g, "");
  if (digits === "") return "";
  const trimmed = digits.replace(/^0+/, "");
  // All zeros is a real price, not an empty box.
  return trimmed === "" ? "0" : groupThousands(trimmed);
}

/**
 * The API's decimal (`"150000.00"`) as the price box displays it (`150.000`).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THIS CANNOT BE `formatPriceEntry`, AND THE REASON IS ONE CHARACTER.
 *
 * A dot means THOUSANDS GROUPING to someone typing id-ID and CENTS to the API.
 * Seeding a dialog through the keystroke formatter therefore reads `"150000.00"`
 * as eight digits and opens the box at `15.000.000`.
 *
 * The two used to be one function, and it worked by coincidence: back when
 * entry was cents-first, shifting those eight digits in from the right happened
 * to land on `150.000,00`. Dropping the cents broke the coincidence — not the
 * contract, which was always two different readings of the same mark. Amounts
 * are held as STRINGS throughout for a related reason: rupiah figures run past
 * what a float represents exactly, and a till is the last place to find out.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * Entry is whole-rupiah, but DISPLAY of a value someone else wrote is not
 * allowed to lose data: `NUMERIC(12, 2)` still stores cents and the API still
 * accepts them, so a stored `99.50` is shown as `99,50` rather than rounded off
 * by the act of opening a dialog. Retyping the field is what drops them, which
 * is a deliberate keystroke rather than a side effect of looking.
 */
export function priceEntryFromApi(decimal: string): string {
  const trimmed = decimal.trim();
  if (trimmed === "") return "";

  const [whole, rest] = trimmed.split(".");
  const wholeDigits = whole.replace(/\D/g, "").replace(/^0+/, "");
  const grouped = wholeDigits === "" ? "0" : groupThousands(wholeDigits);

  const cents = (rest ?? "").replace(/\D/g, "").padEnd(2, "0").slice(0, 2);
  return cents === "00" ? grouped : `${grouped},${cents}`;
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
