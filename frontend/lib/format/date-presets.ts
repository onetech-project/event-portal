/**
 * The named periods the date picker's preset column offers (spec 028 FR-265).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THE ARITHMETIC LIVES HERE, AWAY FROM THE DOM, BECAUSE IT FAILS SILENTLY.
 *
 * Every one of these is a boundary calculation, and boundary calculations do not
 * throw — they return a plausible-looking wrong answer. "Last month" computed as
 * `setMonth(m - 1)` on the 31st of March lands in March, because February has no
 * 31st and the Date object rolls forward. "This week" computed from
 * `getDay() - 1` puts SUNDAY at -1 and reports the week after next. Both produce
 * a range a reader would have to count days to disbelieve.
 *
 * Rendered inside a popover those are untestable without a browser. Here they
 * are six function calls.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * THE VALUES ARE `YYYY-MM-DDTHH:mm`, LOCAL — the same shape every caller of the
 * picker speaks, and never built through `toISOString()`, which converts to UTC
 * and would shift a wall-clock boundary by the viewer's offset. In Jakarta that
 * turns "this month" into "from the last day of last month".
 */

/** One offered period. `start` and `end` are both `YYYY-MM-DDTHH:mm`. */
export type RangePreset = {
  label: string;
  start: string;
  end: string;
};

/**
 * The six presets, computed against `now` (injectable, so a test is not a
 * hostage to the day it runs on).
 *
 * **The order is the design's and is not alphabetical**: each pair reads
 * current-then-previous, and the pairs widen — day, week, month. A reader
 * scanning for "last month" finds it at the bottom because it is the widest,
 * not because of where its first letter falls.
 */
export function rangePresets(now: Date = new Date()): RangePreset[] {
  const today = atMidnight(now);

  const yesterday = addDays(today, -1);

  const thisWeekStart = startOfWeek(today);
  const lastWeekStart = addDays(thisWeekStart, -7);

  const thisMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);

  return [
    { label: "Today", start: dayStart(today), end: dayEnd(today) },
    { label: "Yesterday", start: dayStart(yesterday), end: dayEnd(yesterday) },
    {
      label: "This week",
      start: dayStart(thisWeekStart),
      end: dayEnd(addDays(thisWeekStart, 6)),
    },
    {
      label: "Last week",
      start: dayStart(lastWeekStart),
      end: dayEnd(addDays(lastWeekStart, 6)),
    },
    {
      label: "This month",
      start: dayStart(thisMonthStart),
      end: dayEnd(endOfMonth(thisMonthStart)),
    },
    {
      label: "Last month",
      start: dayStart(lastMonthStart),
      end: dayEnd(endOfMonth(lastMonthStart)),
    },
  ];
}

/**
 * The MONDAY of the calendar week containing `date`.
 *
 * `getDay()` is 0 for Sunday, and that is the whole trap: a naive `- 1` sends
 * Sunday forward a week instead of back six days. `(day + 6) % 7` maps Monday to
 * 0 and Sunday to 6 without a branch.
 */
function startOfWeek(date: Date): Date {
  const offset = (date.getDay() + 6) % 7;
  return addDays(date, -offset);
}

/**
 * The LAST day of `date`'s month.
 *
 * Day 0 of the next month is the last day of this one — the one piece of Date
 * arithmetic that is both idiomatic and correct across every month length,
 * February and leap years included.
 */
function endOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}

/** A copy of `date` at LOCAL midnight, so arithmetic never carries a time. */
function atMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * `date` shifted by whole days.
 *
 * Through the constructor rather than `setDate`, so an out-of-range day number
 * normalises into the neighbouring month instead of mutating the input.
 */
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** `YYYY-MM-DDT00:00`. */
function dayStart(date: Date): string {
  return `${isoDay(date)}T00:00`;
}

/**
 * `YYYY-MM-DDT23:59`.
 *
 * The inclusive end of the day, not midnight of the next one. Both are the same
 * window to a `<` comparison and different windows to a `<=`, and the picker
 * cannot know which its caller will use — so it names the day the reader picked.
 */
function dayEnd(date: Date): string {
  return `${isoDay(date)}T23:59`;
}

/** `YYYY-MM-DD` from the LOCAL fields. */
function isoDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
