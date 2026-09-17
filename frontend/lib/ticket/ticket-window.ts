import { toDateTimeLocal } from "@/lib/format";
import {
  formatDateTimeLocal,
  parseDateTimeLocal,
} from "@/lib/format/date-time-local";

/**
 * The sentence a ticket type's window refusal reads, under the range that
 * caused it (spec 026 FR-016d; data-model §19).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DATES ARE THE FORM'S TO WRITE.
 *
 * The API refuses a window outside its event with a field sentence and no dates:
 * it does not know the reader's display zone, and it once put the event's dates
 * in its field map, where a client read them as messages and the dialog showed
 * nothing. The form holds the event, formats in the browser's zone, and so it
 * names the dates — "Must fall within the event: 01/09/2026, 09.23 —
 * 24/09/2026, 09.23" — joined exactly as the range control joins a range.
 *
 * `null` — use the API's own sentence — when the form's values do NOT fall
 * outside the event it holds. The refusal still happened, so the event it holds
 * is stale: moved in another tab after this dialog opened. Printing those dates
 * would be a confident wrong answer.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type WindowField = "eventStart" | "eventEnd" | "salesEnd";

export function windowRefusalSentence(
  field: WindowField,
  event: { start_date: string; end_date: string },
  values: Partial<Record<WindowField, string>>,
): string | null {
  const opens = toDateTimeLocal(event.start_date);
  const closes = toDateTimeLocal(event.end_date);
  const value = values[field] ?? "";
  if (!opens || !closes || !value) return null;

  // `YYYY-MM-DDTHH:mm` sorts as time does, at the minute precision the form
  // holds. A value equal to a bound is inside it.
  const outside = field === "eventStart" ? value < opens : value > closes;
  if (!outside) return null;

  return `Must fall within the event: ${display(opens)} — ${display(closes)}`;
}

/** The range control's own format for one end: `DD/MM/YYYY, HH.mm`. */
function display(local: string): string {
  const parsed = parseDateTimeLocal(local);
  return parsed ? formatDateTimeLocal(parsed, local.slice(11, 16)) : local;
}
