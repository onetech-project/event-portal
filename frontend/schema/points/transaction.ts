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
/*
 * ═════════════════════════════════════════════════════════════════════════════
 * THE ENTRY FORMATTING NOW LIVES IN `lib/format/rupiah.ts`.
 *
 * It moved so the ticket and package price fields could share the till's
 * formatting without the event detail importing from the tenant surface.
 * `parseRupiah` is re-exported here because existing callers name this module.
 *
 * `formatAmountEntry` is NOT among them any more: it is deleted. It rendered a
 * till amount cents-first — `10.000,00` — and the till now enters whole rupiah
 * through `formatPriceEntry`, like every other money box. See that file's
 * header for why the cents went.
 *
 * `amountProblem` below did NOT move, and must not: it refuses ZERO, which is
 * right for a sale and wrong for a price.
 * ═════════════════════════════════════════════════════════════════════════════
 */
export { parseRupiah } from "@/lib/format/rupiah";

// Also imported, not only re-exported: `amountProblem` below reads it.
import { parseRupiah } from "@/lib/format/rupiah";

/*
 * `meetsMinimum` WAS HERE and is gone with the rule it enforced (FR-068 and
 * FR-079, withdrawn). It compared a parsed amount against the event's floor.
 * There is no floor: the tenant rule expresses any an organiser wants, and what
 * remains is a zero-or-negative check, which `amountProblem` does through
 * `compareDecimal` below.
 */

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
 * The reason is STATED, never merely a dead button — an operator facing a
 * disabled control with no explanation concludes the till is broken. So the
 * disabling and the wording come from one function: the field renders what it
 * returns, and the form disables on the same value. They cannot disagree.
 *
 * THERE IS NO MINIMUM ANY MORE (FR-068 and FR-079, withdrawn). This used to take
 * the event's configured floor and refuse anything below it; the tenant rule
 * expresses any floor an organiser wants, so the scalar is gone and any positive
 * amount is submittable. What remains is malformed input — and ZERO, which the
 * API refuses as malformed rather than as too small.
 */
export function amountProblem(raw: string): string | null {
  if (raw.trim() === "") return null;

  const amount = parseRupiah(raw);
  if (amount === null) return "Enter the amount in rupiah, like 50.000.";

  if (compareDecimal(amount, "0") <= 0) {
    return "Enter an amount greater than zero.";
  }

  return null;
}

/** Whether this entry is a complete, submittable amount. */
export function amountIsReady(raw: string): boolean {
  return raw.trim() !== "" && amountProblem(raw) === null;
}
