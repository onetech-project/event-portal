/**
 * The holder form's phone field (spec 011 FR-006, clarified 2026-08-07, floor
 * raised 2026-08-13).
 *
 * 12-15 digits and nothing but digits. Length is the whole rule: no prefix is
 * required, and the digits are counted on the value exactly as typed. A guest
 * may enter `628123456789` or `081234567890` and whichever they chose is what
 * gets stored — but a shorter local-form number like `08123456789` is eleven
 * digits and is refused, which is the one case the raised floor changes.
 *
 * The message matches the server's word for word: both surface on the same
 * inline field slot, and two wordings for one rule read as two rules.
 */

export const PHONE_MESSAGE = "Enter a phone number of 12-15 digits.";

/**
 * Whatever was typed or pasted → the digits of it, capped at the 15 the server
 * accepts. Nothing else is touched: a leading 0 stays a leading 0 and a leading
 * 62 stays a leading 62, because FR-006 keeps whichever form the guest chose.
 * A pasted "+62 812-3456-789" therefore lands on "628123456789" — the
 * separators and the "+" fall away, the number itself does not change form.
 */
export function phoneDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 15);
}
