/**
 * The `datetime-local` string, and the three things anyone needs to do with it.
 *
 * `YYYY-MM-DDTHH:mm` is what `<input type="datetime-local">` reads and writes,
 * and what `toDateTimeLocal` / `toApiDateTime` already convert between and the
 * API's shape. Keeping `DateTimePicker` on the same string means it drops in
 * where an input was, and no call site gains a timezone conversion.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LOCAL, AND NEVER THROUGH `Date.toISOString()`.
 *
 * `toISOString` converts to UTC. Formatting a local wall-clock time through it
 * shifts the value by the viewer's offset — so 09:00 in Jakarta comes back as
 * 02:00, and the bug only appears for people not on UTC. Every function here
 * reads and writes the local fields directly.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** Parses `YYYY-MM-DDTHH:mm` as LOCAL time. Null for empty or malformed. */
export function parseDateTimeLocal(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, y, m, d, hh, mm] = match;
  // The Date constructor's month is 0-based, and it is the single likeliest
  // off-by-one in this file.
  const date = new Date(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The trigger's label: `27/08/2026, 09.00` — the design's format exactly
 * (node 1583-1240).
 *
 * Numeric day-first with a DOT between hours and minutes, which is how the
 * design writes it and how the operators reading it write it. The time is
 * passed in rather than read off the `Date`, because the caller already holds
 * the authoritative `HH:mm` and re-deriving it would round-trip through
 * timezone handling for no reason.
 */
export function formatDateTimeLocal(date: Date, time: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const day = `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
  return time ? `${day}, ${time.replace(":", ".")}` : day;
}

/**
 * Puts `date`'s day onto `current`'s time, returning `YYYY-MM-DDTHH:mm`.
 *
 * Preserving the time is the point: choosing a new day from the calendar must
 * not reset an end time to midnight, which is what taking the calendar's own
 * `Date` wholesale would do — it arrives at 00:00.
 */
export function mergeDateAndTime(date: Date, current: string): string {
  const time = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(current)?.[1] ?? "00:00";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${time}`;
}
