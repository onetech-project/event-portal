"use client";

import { TimeColumn } from "@/components/ui/time-column";
import {
  fromTimeParts,
  toTimeParts,
  type Meridiem,
} from "@/lib/format/time-columns";

/*
  The option lists live HERE rather than in `lib/format/time-columns.ts`, and
  not by preference: `contract/one-component-per-file` counts uppercase EXPORTS
  whose initialiser is a call, so `export const HOURS_12 = Array.from(…)` reads
  as a second component in a module that already exports one. The rule prefers a
  false positive to a false negative, which is the right trade — and these are
  the only consumer anyway, so there was nothing for the lib to export them for.

  The 12/24 ARITHMETIC stays in the lib, because that is the part that goes
  wrong silently and needs testing without a DOM.
*/
const HOURS_12 = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const MERIDIEMS: Meridiem[] = ["AM", "PM"];

/**
 * Hour, minute and AM/PM as three endless columns (spec 027 FR-247).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THREE COLUMNS DISPLAYED, ONE 24-HOUR VALUE STORED.
 *
 * The value in and out is `HH:mm` in 24-hour form, because that is the half of
 * `YYYY-MM-DDTHH:mm` every caller already speaks — `toApiDateTime` and
 * `toDateTimeLocal` convert between that shape and the API's, and nothing about
 * this control may make a call site gain a conversion.
 *
 * The 12/24 arithmetic lives in `lib/format/time-columns.ts` rather than here,
 * because `12 AM = 00` and `12 PM = 12` is the one thing that goes wrong
 * silently and it needs testing without a DOM.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TimeColumns({
  value,
  onChange,
  label,
}: {
  /** `HH:mm`, 24-hour. */
  value: string;
  onChange: (next: string) => void;
  /** "Start" or "End", shown above the columns as the drawing has it. */
  label?: string;
}) {
  const parts = toTimeParts(value);

  return (
    <div className="flex h-full flex-col items-center gap-1">
      {label ? (
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
      ) : null}

      <div className="flex h-full items-stretch gap-0.5 sm:gap-1">
        <TimeColumn
          options={HOURS_12}
          value={parts.hour12}
          label="Hour"
          render={(h) => String(h).padStart(2, "0")}
          onChange={(hour12) => onChange(fromTimeParts({ ...parts, hour12 }))}
        />
        <TimeColumn
          options={MINUTES}
          value={parts.minute}
          label="Minute"
          render={(m) => String(m).padStart(2, "0")}
          onChange={(minute) => onChange(fromTimeParts({ ...parts, minute }))}
        />
        <TimeColumn
          options={MERIDIEMS}
          value={parts.meridiem}
          label="AM or PM"
          // TWO options, so there is nothing to scroll through: stepping past
          // PM stops rather than looping back to AM (spec 027 FR-247).
          wrap={false}
          onChange={(meridiem: Meridiem) =>
            onChange(fromTimeParts({ ...parts, meridiem }))
          }
        />
      </div>
    </div>
  );
}
