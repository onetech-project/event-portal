/**
 * The `datetime-local` string, and the three things anyone needs to do with it.
 *
 * `YYYY-MM-DDTHH:mm` is what `<input type="datetime-local">` reads and writes,
 * and what `toDateTimeLocal` / `toApiDateTime` already convert between and the
 * API's shape. Keeping `DatePicker` on the same string means it drops in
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

/**
 * Holds `value` inside a DATETIME bound, and leaves it alone for a day bound
 * (spec 026 FR-016d).
 *
 * A bound is `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. A day bound is the calendar's
 * to enforce, a whole day at a time, and nothing here changes it. A datetime
 * bound adds what the calendar cannot: on the bound's own day, the TIME. An
 * event starting at 09:23 left 00:00 on its first day selectable, and the
 * server refused the window that invited — which is how the reported silent
 * ticket refusal was reachable at all.
 *
 * The comparison is on the strings: `YYYY-MM-DDTHH:mm` sorts as time does.
 * Applied when a value CHANGES, never on render — a stored value already outside
 * the bounds still shows as it is, so the reader can see what they are changing.
 */
export function clampToBounds(
  value: string,
  min?: string,
  max?: string,
): string {
  if (!value) return value;
  if (min && min.length >= 16 && value < min.slice(0, 16))
    return min.slice(0, 16);
  if (max && max.length >= 16 && value > max.slice(0, 16))
    return max.slice(0, 16);
  return value;
}

/**
 * The `{period}` in the Attendance Overview's caption (spec 028 FR-264).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * A CAPTION THAT NEVER READS EMPTY.
 *
 * With a range applied it names the range — "3 Sep – 10 Sep". With none applied
 * it names the CURRENT MONTH rather than saying nothing, because the caption is
 * a sentence ("Total Registrations — MANJO Jakarta — September 2026") and a
 * sentence with a hole in it reads as a bug. The unfiltered list is still every
 * row, whatever month it is; the month is context for the reader, not a claim
 * about what is shown.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * THE YEAR APPEARS ONLY WHEN IT IS NOT THIS ONE. "3 Sep – 10 Sep" is the
 * compact pair the design asks for, and it is unambiguous for the ~99% of ranges
 * that sit inside the year the reader is in. A range in another year is exactly
 * the case where dropping the year turns a correct caption into a wrong one, so
 * that case keeps it.
 */
export function formatPeriodLabel(
  start: string,
  end: string,
  now: Date = new Date(),
): string {
  const from = parseDateTimeLocal(start);
  const to = parseDateTimeLocal(end);
  if (!from || !to) {
    return `${MONTHS[now.getMonth()]} ${now.getFullYear()}`;
  }

  const thisYear = now.getFullYear();
  const showYear =
    from.getFullYear() !== thisYear || to.getFullYear() !== thisYear;
  return `${compactDay(from, showYear)} – ${compactDay(to, showYear)}`;
}

/** "3 Sep", or "3 Sep 2025" when the year is carrying meaning. */
function compactDay(date: Date, withYear: boolean): string {
  const base = `${date.getDate()} ${SHORT_MONTHS[date.getMonth()]}`;
  return withYear ? `${base} ${date.getFullYear()}` : base;
}

/*
  SPELLED OUT RATHER THAN TAKEN FROM `Intl.DateTimeFormat`.

  `toLocaleString` reads the RUNTIME's locale, which is the server's on a server
  component and the reader's in the browser — so the same caption renders
  "September" on one and "septembre" on the other, and React reports a hydration
  mismatch for a string nobody chose to translate. This console is written in
  English; when it is not, the words move to wherever the rest of them live.
*/
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHORT_MONTHS = MONTHS.map((m) => m.slice(0, 3));
