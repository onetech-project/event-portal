/**
 * What a till may submit, decided in one place.
 *
 * Both halves are pure functions over values rather than a zod object, and that
 * is deliberate: the two rules this file exists for — the minimum amount and
 * the file constraint — must produce a REASON the operator reads before any
 * submission is attempted (FR-079, FR-082). A resolver that runs on submit is
 * the wrong shape for a rule whose whole job is to fire earlier than that.
 *
 * NEITHER IS ENFORCEMENT. The API refuses a sale below the minimum on its own
 * (FR-080) and the upload credential carries the size and type limits into the
 * object store itself, which is what actually stops a large or wrong file. What
 * is here is the part that has to happen at the counter, in front of a person.
 */

/**
 * The proof's ceiling and allowed types, mirroring
 * `backend/pkg/objectstore/objectstore.go`.
 *
 * The list is two MIME values, not three: "JPG, JPEG and PNG" (FR-081) names
 * three extensions that are two media types. It is an equality list and not
 * `image/*` for the same reason it is one on the server — `image/svg+xml` is
 * scriptable, and a stored SVG is an XSS aimed at whichever member of staff
 * opens the proof.
 */
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
export const PROOF_CONTENT_TYPES = ["image/jpeg", "image/png"] as const;

/**
 * Why this file cannot be used, or null when it can.
 *
 * The message names the constraint AND the file's own value, because "too
 * large" sends an operator back to the camera to take the same photo again
 * while "5 MB max, this one is 8.4 MB" tells them to pick a different one.
 */
export function proofRejection(file: {
  name: string;
  type: string;
  size: number;
}): string | null {
  if (!(PROOF_CONTENT_TYPES as readonly string[]).includes(file.type)) {
    return "Attach a JPG, JPEG or PNG image. That file is a different kind.";
  }
  if (file.size > PROOF_MAX_BYTES) {
    return `That image is ${megabytes(file.size)} MB. The limit is 5 MB — take the photo again at a lower size, or pick another.`;
  }
  if (file.size === 0) {
    return "That file is empty. Attach the payment proof again.";
  }
  return null;
}

function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/**
 * Reads what an operator typed into the amount box.
 *
 * Accepts the dot grouping id-ID money is written with ("50.000"), a bare
 * number, and a comma decimal ("50000,50"). Returns null for anything else,
 * which the caller renders as "enter an amount" rather than as a zero — a till
 * that silently reads an unparseable entry as nothing is a till that records
 * free drinks.
 *
 * Returned as a STRING in the API's own decimal form, never as a JavaScript
 * number: the value goes on to be divided by the step amount, and a binary
 * float is the wrong type to hand an exact-arithmetic server.
 */
/**
 * Formats keystrokes the way a card terminal does: every digit shifts in from
 * the right, so `1000000` becomes `10.000,00`.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY CENTS-FIRST AND NOT "GROUP WHAT THEY TYPED".
 *
 * There is no decimal key, so there is no decimal to mis-key. An operator
 * cannot produce Rp5.000.000 by slipping on a comma while entering Rp50.000 —
 * the only way to be wrong is to type the wrong number of digits, which is
 * visible in the field as they go.
 *
 * The cost is real and worth stating: someone typing `50000` and meaning
 * Rp50.000 gets `500,00`. That is the trade — a wrong amount that is obvious
 * on screen, in exchange for making a 100× error impossible.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Everything that is not a digit is discarded, so pasting `Rp 50.000,00`
 * behaves the same as typing it. Empty input stays empty rather than becoming
 * `0,00`, so the field can show its placeholder.
 */
export function formatAmountEntry(raw: string): string {
  // ALL leading zeros go, not just the ones before another digit — and that is
  // what lets the field be emptied. Backspacing `0,05` leaves `0,0`, whose
  // digits are `00`; keeping one of them padded straight back to `0,00`, so the
  // box could never be cleared once anything had been typed. An operator who
  // mis-keys an amount has to be able to start again.
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
  if (digits === "") return "";

  // Held as a STRING, never a number: rupiah amounts run past what a float
  // represents exactly, and a till is the last place to discover that.
  const padded = digits.padStart(3, "0");
  const whole = padded.slice(0, -2);
  const cents = padded.slice(-2);

  return `${groupThousands(whole)},${cents}`;
}

/** `1234567` to `1.234.567`, the Indonesian grouping. */
function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function parseRupiah(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;

  // Dots group thousands here; a comma is the decimal mark.
  const normalised = trimmed.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return null;

  return normalised;
}

/**
 * Whether the parsed amount clears the event's floor.
 *
 * Compared as decimal strings rather than as numbers, using the same
 * left-padded digit comparison money deserves. Both sides come from the API or
 * from `parseRupiah`, so both are already `\d+(\.\d{1,2})?`.
 */
export function meetsMinimum(amount: string, minimum: string): boolean {
  return compareDecimal(amount, minimum) >= 0;
}

/** -1, 0 or 1. Both arguments must be unsigned decimal strings. */
export function compareDecimal(a: string, b: string): number {
  const [aWhole = "0", aFrac = ""] = a.split(".");
  const [bWhole = "0", bFrac = ""] = b.split(".");

  const whole = compareDigits(aWhole, bWhole);
  if (whole !== 0) return whole;

  const width = Math.max(aFrac.length, bFrac.length);
  return compareDigits(aFrac.padEnd(width, "0"), bFrac.padEnd(width, "0"));
}

function compareDigits(a: string, b: string): number {
  const width = Math.max(a.length, b.length);
  const left = a.padStart(width, "0");
  const right = b.padStart(width, "0");
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * Renders an amount the way FR-083's dialog spells it: "Rp50.000", the prefix
 * against the digits exactly as the requirement writes `Rp[amount]`.
 */
export function formatRupiah(amount: string): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return `Rp${amount}`;
  return `Rp${new Intl.NumberFormat("id-ID", {
    maximumFractionDigits: 2,
  }).format(value)}`;
}

/**
 * Why this entry cannot be submitted yet, or null when it can.
 *
 * FR-079 requires the reason to be STATED, not merely for the button to be
 * dead — an operator facing a disabled control with no explanation concludes
 * the till is broken. So the disabling and the wording come from one function:
 * the field renders what it returns, and the form disables on the same value.
 * They cannot disagree.
 */
export function amountProblem(raw: string, minimum: string): string | null {
  if (raw.trim() === "") return null;

  const amount = parseRupiah(raw);
  if (amount === null) return "Enter the amount in rupiah, like 50.000.";

  if (!meetsMinimum(amount, minimum)) {
    return `The minimum sale is ${formatRupiah(minimum)}.`;
  }
  return null;
}

/** Whether this entry is a complete, submittable amount. */
export function amountIsReady(raw: string, minimum: string): boolean {
  return raw.trim() !== "" && amountProblem(raw, minimum) === null;
}
