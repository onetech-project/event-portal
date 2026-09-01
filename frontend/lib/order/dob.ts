/**
 * Date-of-birth text, as the holder forms take it (spec 011, clarified
 * 2026-08-06).
 *
 * Typed as DD/MM/YYYY rather than picked from a calendar control, and crossing
 * the wire as ISO YYYY-MM-DD. Extracted from `visitor-form.tsx` so the schema
 * that validates it and the input that masks it share one definition instead of
 * each carrying a copy (frontend-architecture-refactor FR-033a).
 */

export const DOB_PATTERN = /^\d{2}\/\d{2}\/\d{4}$/;

/** "31/12/1999" → "1999-12-31"; null when not a real calendar date. */
export function dobToIso(value: string): string | null {
  if (!DOB_PATTERN.test(value)) return null;
  const day = Number(value.slice(0, 2));
  const month = Number(value.slice(3, 5));
  const year = Number(value.slice(6));
  // Round-trip through Date to reject e.g. 31/02/2000 (Date rolls it over).
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${value.slice(6)}-${value.slice(3, 5)}-${value.slice(0, 2)}`;
}

/** The guest's local calendar date as ISO, e.g. "2026-08-06". */
export function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Keeps only digits and re-inserts the slashes: "31121999" → "31/12/1999". */
export function maskDob(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
    .filter((part) => part !== "")
    .join("/");
}
