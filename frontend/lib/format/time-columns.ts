/**
 * Conversion between a stored 24-hour `HH:mm` and the three columns the time
 * picker shows (spec 027 FR-247).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A PURE MODULE, BECAUSE THE ONE THING THAT GOES WRONG HERE CANNOT BE SEEN.
 *
 * `12 AM` is `00` and `12 PM` is `12`. The obvious expression — `hour % 12` —
 * maps midnight to 0 and renders a column reading "00 AM", and maps noon to 0
 * too. Both are silent: the picker looks right, the stored value is twelve hours
 * out, and the first person to notice is whoever arrives at a gate.
 *
 * Keeping it out of the component means the boundary is tested without a DOM,
 * where happy-dom reports every layout measurement as 0 and an assertion about
 * a rendered column can pass while saying nothing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE STORED SHAPE NEVER CHANGES. Callers speak `YYYY-MM-DDTHH:mm` — what
 * `<input type="datetime-local">` produced — because `toApiDateTime` and
 * `toDateTimeLocal` convert between that and the API's, and every call site
 * depends on it.
 */

export type Meridiem = "AM" | "PM";

export type TimeParts = {
  /** 1–12, as displayed. NEVER 0 — that is the bug this module exists for. */
  hour12: number;
  /** 0–59. */
  minute: number;
  meridiem: Meridiem;
};

/**
 * Splits a 24-hour `HH:mm` into the displayed columns.
 *
 * Returns midnight for anything unparseable, rather than throwing: the value may
 * legitimately be `""` (unset), and a picker that crashed on an empty field
 * would take the whole form with it.
 */
export function toTimeParts(value: string): TimeParts {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return { hour12: 12, minute: 0, meridiem: "AM" };

  const hour24 = clamp(Number(match[1]), 0, 23);
  const minute = clamp(Number(match[2]), 0, 59);

  return {
    // 0 → 12 AM and 12 → 12 PM. `% 12` alone produces 0 for both.
    hour12: hour24 % 12 === 0 ? 12 : hour24 % 12,
    minute,
    meridiem: hour24 < 12 ? "AM" : "PM",
  };
}

/** Rebuilds a 24-hour `HH:mm` from the displayed columns. */
export function fromTimeParts({ hour12, minute, meridiem }: TimeParts): string {
  // 12 AM is 00; 12 PM is 12. Every other hour is itself, plus 12 in the
  // afternoon.
  const base = hour12 % 12;
  const hour24 = meridiem === "PM" ? base + 12 : base;
  return `${pad(hour24)}:${pad(minute)}`;
}

/**
 * The value `steps` places along a column, wrapping at both ends.
 *
 * Wrapping is what makes the columns endless (FR-247): past the last value the
 * first follows, so correcting an overshoot at the 12/01 or 59/00 boundary costs
 * one nudge instead of a scroll back through the whole list.
 *
 * Negative `steps` walk backwards, and the modulo is corrected for JavaScript's
 * `%` returning a negative remainder — the reason `-1 % 12` is `-1` here rather
 * than `11` in most other languages' terms.
 */
export function wrapIndex(
  index: number,
  steps: number,
  length: number,
): number {
  if (length <= 0) return 0;
  return (((index + steps) % length) + length) % length;
}

/**
 * The window of values a column shows, with `selected` at the CENTRE index.
 *
 * `radius` values either side, wrapping, so the list travels under a fixed
 * selection rather than the selection travelling down a list.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ALWAYS `radius * 2 + 1` SLOTS, AND THE SELECTION IS ALWAYS THE MIDDLE ONE.
 *
 * A list shorter than the window is PADDED with nulls rather than repeated.
 * AM/PM wrapped blindly renders AM PM AM PM AM PM AM — the same two choices
 * three and a half times, which reads as a long list and leaves the reader
 * comparing one "AM" against another.
 *
 * Padding rather than simply returning the two values is what keeps the columns
 * ALIGNED: every column hands back the same number of slots with the chosen
 * value at index `radius`, so the selected AM sits on the same line as the
 * selected hour and minute. Centring a two-row block inside the taller column
 * instead leaves it floating a row above them.
 *
 * Scrolling such a column still WRAPS; only the rendering stops repeating.
 * `wrapIndex` governs movement, this governs what is drawn.
 *
 * The padding threshold is `<`, not `<=`: a five-option list in a five-row
 * window already shows each value exactly once, rotated so the selection sits in
 * the middle — that is the wrapping working, not a repeat.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function columnWindow<T>(
  options: readonly T[],
  selectedIndex: number,
  radius: number,
): (T | null)[] {
  const size = radius * 2 + 1;

  if (options.length >= size) {
    const out: (T | null)[] = [];
    for (let offset = -radius; offset <= radius; offset += 1) {
      out.push(options[wrapIndex(selectedIndex, offset, options.length)]);
    }
    return out;
  }

  // Short list: place each option at its own distance from the selection, and
  // leave the rest empty. No wrapping here — that is what would repeat.
  const out: (T | null)[] = Array.from({ length: size }, () => null);
  for (let offset = -radius; offset <= radius; offset += 1) {
    const index = selectedIndex + offset;
    if (index < 0 || index >= options.length) continue;
    out[radius + offset] = options[index] ?? null;
  }
  return out;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function clamp(n: number, low: number, high: number): number {
  if (Number.isNaN(n)) return low;
  return Math.min(Math.max(n, low), high);
}
