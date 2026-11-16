"use client";

import { CalendarIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TimeColumns } from "@/components/ui/time-columns";
import {
  clampToBounds,
  formatDateTimeLocal,
  mergeDateAndTime,
  parseDateTimeLocal,
} from "@/lib/format/date-time-local";
import { rangePresets } from "@/lib/format/date-presets";
import { cn } from "@/lib/utils";

/**
 * THE date picker — one component for every date a console screen picks (spec
 * 028 FR-265).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * ONE COMPONENT, BECAUSE TWO OF THEM HAD ALREADY STARTED TO DISAGREE.
 *
 * This replaces `date-time-picker.tsx` and `date-time-range-picker.tsx`, which
 * were a single and a range control written a week apart. They shared
 * `TimeColumns` and nothing else, and the drift was already visible: the range
 * picker's popover clamped itself to the viewport and stacked on a phone, and
 * the single one did not — so the same control was usable at 390px in one dialog
 * and ran off the screen in another. Neither file was wrong; there were simply
 * two places to fix it and one of them got fixed.
 *
 * Adding a third file for the Attendance Overview's header — a range, with
 * presets, without times — would have made that three. So the shape is props on
 * one component instead: `type`, `presets`, `time`.
 *
 * **Importing `Calendar` directly to pick a date is a prohibited end-run around
 * this** (FR-265). One rendered date control = this component.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * THE VALUE CONTRACT IS UNCHANGED AND MUST STAY UNCHANGED: every value in and
 * out is `YYYY-MM-DDTHH:mm`, the shape `<input type="datetime-local">` produced.
 * `toApiDateTime` and `toDateTimeLocal` convert between that and the API's at
 * the edges, so nothing here pushes a timezone conversion into a call site.
 * `""` means UNSET and stays reachable — for the leaderboard's window an empty
 * bound is a real setting, not a field somebody forgot.
 *
 * EVERY DATE IS LOCAL, and never travels through `toISOString()`, which converts
 * to UTC and would shift a wall-clock time by the viewer's offset — a bug that
 * appears only for people not on UTC.
 */
export type DatePickerProps = Readonly<
  | {
      type: "single";
      /** `YYYY-MM-DDTHH:mm`, or "" for unset. */
      value: string;
      onChange: (next: string) => void;
      /**
       * Earliest selectable moment, as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`.
       * Absent means no lower bound.
       *
       * A DAY bound is day-granular: the calendar disables whole days, so
       * `2026-09-01` leaves 00:00 on the 1st selectable even when whatever set
       * the bound happens at 09:00. That is right when the server rule pairing
       * with it is day-granular too — the leaderboard duration's is.
       *
       * A DATETIME bound is for a server rule that is not (spec 026 FR-016d).
       * The calendar still works in days, and a value moved onto the bound's own
       * day — by a day pick or a time column — is held at the bound's time. The
       * ticket type's windows use it: `checkEventWindowWithin` compares exact
       * times, and a day bound invited a choice it then refused.
       */
      min?: string;
      /** Latest selectable moment; the same two forms as `min`. */
      max?: string;
      /** Hour/minute columns beside the calendar. Default true. */
      time?: boolean;
      placeholder?: string;
      id?: string;
      disabled?: boolean;
      className?: string;
    }
  | {
      type: "range";
      /** `YYYY-MM-DDTHH:mm`, or "" for unset. */
      start: string;
      end: string;
      onChange: (next: { start: string; end: string }) => void;
      /** Earliest selectable moment, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`; see the single variant. */
      min?: string;
      /** Latest selectable moment; the same two forms as `min`. */
      max?: string;
      /**
       * The preset column, LEFT of the calendar (FR-265).
       *
       * Offered on ranges alone, and that is a type-level decision rather than
       * an oversight: every preset — today, this week, last month — names a
       * SPAN. "Today" on a single picker would be a shortcut for one click on a
       * calendar already showing today, which is not worth a column.
       */
      presets?: boolean;
      /** Hour/minute columns beside the calendar. Default true. */
      time?: boolean;
      placeholder?: string;
      id?: string;
      disabled?: boolean;
      className?: string;
    }
>;

export function DatePicker(props: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const showTime = props.time ?? true;
  const presets = props.type === "range" && props.presets === true;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            id={props.id}
            disabled={props.disabled}
            className={cn(
              "w-full justify-between font-normal",
              props.className,
            )}
          >
            {/*
              TRUNCATED, NOT CLIPPED (FR-252).

              A range prints both endpoints as ONE string — "01/09/2026, 09.23 —
              24/09/2026, 09.23" — and `Button` carries `whitespace-nowrap`, so
              in a narrow column the text ran under the icon and off the edge of
              the control rather than the control adapting. `min-w-0` is what
              lets a flex child shrink below its content at all; `truncate` is
              what then ends it with an ellipsis instead of a cut-off digit.

              The icon keeps its place: `Button` already gives every svg
              `shrink-0`, so the text yields and the affordance does not.
            */}
            <span className="min-w-0 truncate">
              <TriggerLabel {...props} showTime={showTime} />
            </span>
            <CalendarIcon aria-hidden className="size-4 opacity-60" />
          </Button>
        }
      />

      {/*
        ─────────────────────────────────────────────────────────────────────
        STACKED ON A PHONE, SIDE BY SIDE FROM `sm`.

        A calendar beside two three-column time blocks is around 560px wide. On
        a 390px screen that ran off the edge and took the End columns with it —
        the control was unusable rather than merely cramped.

        `max-w-` clamps it to the viewport, so a narrow screen can never be
        handed a popover wider than itself.

        `max-h-[var(--available-height,…)]` with `overflow-auto` does the same
        vertically. The positioner publishes how much room it actually found,
        which is the only number accounting for the TRIGGER's position as well
        as the viewport; the `dvh` fallback covers the case where that variable
        is unset. Stacked, the calendar and both time blocks come to ~500px,
        taller than a short phone in landscape and taller than a portrait screen
        once a dialog has pushed the trigger down the page — the month header
        and the navigation arrows ended up above the top of the window.

        `dvh`, not `vh`: on a phone `vh` is the viewport WITHOUT the browser
        chrome that is actually on screen, so a `100vh` box is taller than the
        space the user can see and the overflow simply moves.

        `items-stretch` is what makes the time block match the CALENDAR's height
        when they ARE side by side; stacked it is harmless.
        ─────────────────────────────────────────────────────────────────────
      */}
      <PopoverContent
        className="flex max-h-(--available-height,calc(100dvh-2rem)) w-auto max-w-[calc(100vw-2rem)] flex-col items-stretch gap-3 overflow-auto p-3 sm:flex-row"
        align="start"
        // Keeps a tall popup off the viewport's edges rather than letting the
        // positioner anchor it partly above the top.
        collisionPadding={16}
      >
        {presets && props.type === "range" ? (
          <PresetColumn
            onPick={(next) => {
              props.onChange(next);
              // A PRESET IS A COMPLETE ANSWER, so the popover closes on it. A
              // calendar click cannot close — the first click of a range is
              // half an answer — which is why this and `onSelect` differ.
              setOpen(false);
            }}
          />
        ) : null}

        {props.type === "single" ? (
          <Calendar
            mode="single"
            selected={parseDateTimeLocal(props.value) ?? undefined}
            defaultMonth={openingMonth(props.value, props.min, props.max)}
            endMonth={lastReachableMonth(props.value, props.min, props.max)}
            captionLayout="dropdown"
            // Same matcher as the range variant below. A value ALREADY outside
            // the bounds still renders as selected — bounds constrain what can
            // be PICKED, and hiding a stored value would leave a reader unable
            // to see what they are about to change.
            disabled={boundsMatcher(props.min, props.max)}
            onSelect={(date) => {
              if (!date) return;
              // The TIME is preserved across a date change. Picking a new day
              // must not silently reset an end time back to midnight, which is
              // what taking the calendar's own `Date` wholesale would do — it
              // arrives at 00:00.
              props.onChange(
                clampToBounds(
                  mergeDateAndTime(date, props.value),
                  props.min,
                  props.max,
                ),
              );
            }}
          />
        ) : (
          <Calendar
            mode="range"
            selected={
              parseDateTimeLocal(props.start)
                ? {
                    from: parseDateTimeLocal(props.start) ?? undefined,
                    to: parseDateTimeLocal(props.end) ?? undefined,
                  }
                : undefined
            }
            defaultMonth={openingMonth(
              props.start || props.end,
              props.min,
              props.max,
            )}
            endMonth={lastReachableMonth(
              props.start,
              props.end,
              props.min,
              props.max,
            )}
            captionLayout="dropdown"
            // `before`/`after` is react-day-picker's own matcher shape,
            // verified 2026-09-12 against v10. Omitting a bound leaves that
            // side open.
            disabled={boundsMatcher(props.min, props.max)}
            // A range dragged ACROSS a disabled day resets rather than silently
            // spanning it — otherwise the picker would produce exactly the
            // window the bounds exist to refuse.
            excludeDisabled
            onSelect={(range) => {
              if (!range?.from) return;
              props.onChange({
                // The TIME survives the date change on both ends — held inside a
                // datetime bound when the day moved onto the bound's own day.
                start: clampToBounds(
                  mergeDateAndTime(range.from, props.start),
                  props.min,
                  props.max,
                ),
                end: range.to
                  ? clampToBounds(
                      mergeDateAndTime(range.to, props.end),
                      props.min,
                      props.max,
                    )
                  : "",
              });
            }}
          />
        )}

        {/*
          The rule that separates the halves follows the stack: a top border
          when they sit one above the other, a left border when they sit beside
          each other.
        */}
        {showTime ? (
          <div className="flex items-stretch justify-center gap-2 border-t border-border pt-3 sm:justify-start sm:gap-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-3">
            {props.type === "single" ? (
              <TimeColumns
                value={props.value.slice(11, 16) || "00:00"}
                onChange={(next) =>
                  props.onChange(
                    clampToBounds(
                      withTime(props.value, next),
                      props.min,
                      props.max,
                    ),
                  )
                }
              />
            ) : (
              <>
                <TimeColumns
                  label="Start"
                  value={props.start.slice(11, 16) || "00:00"}
                  onChange={(next) =>
                    props.onChange({
                      start: clampToBounds(
                        withTime(props.start, next),
                        props.min,
                        props.max,
                      ),
                      end: props.end,
                    })
                  }
                />
                <TimeColumns
                  label="End"
                  value={props.end.slice(11, 16) || "00:00"}
                  onChange={(next) =>
                    props.onChange({
                      start: props.start,
                      end: clampToBounds(
                        withTime(props.end, next),
                        props.min,
                        props.max,
                      ),
                    })
                  }
                />
              </>
            )}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * What the closed control says.
 *
 * A range shows BOTH ends or the placeholder — never a half-built range, which
 * would read as a setting the operator had finished making.
 */
function TriggerLabel(props: DatePickerProps & { showTime: boolean }) {
  if (props.type === "single") {
    const parsed = parseDateTimeLocal(props.value);
    if (!parsed) {
      return (
        <span className="text-muted-foreground">
          {props.placeholder ?? "Pick a date and time"}
        </span>
      );
    }
    return (
      <>
        {formatDateTimeLocal(
          parsed,
          props.showTime ? props.value.slice(11, 16) : "",
        )}
      </>
    );
  }

  const from = parseDateTimeLocal(props.start);
  const to = parseDateTimeLocal(props.end);
  if (!from || !to) {
    return (
      <span className="text-muted-foreground">
        {props.placeholder ?? "Pick a date range"}
      </span>
    );
  }
  const startTime = props.showTime ? props.start.slice(11, 16) : "";
  const endTime = props.showTime ? props.end.slice(11, 16) : "";
  return (
    <>
      {formatDateTimeLocal(from, startTime)} —{" "}
      {formatDateTimeLocal(to, endTime)}
    </>
  );
}

/**
 * The preset column, LEFT of the calendar (FR-265).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * A PRESET IS AN EXACT SELECTION, NOT A STARTING POINT.
 *
 * Each one sets both ends to its own boundaries and applies immediately. The
 * alternative — seed the calendar and let the operator adjust — makes "last
 * month" mean "roughly last month", and the whole reason a reader reaches for a
 * named period is that they do not want to count days.
 *
 * The WEEK is the calendar week, Monday to Sunday, not a rolling seven days;
 * the MONTH is the calendar month. "Last month" never overflows into the
 * current one, which is the bug a naive `setMonth(-1)` produces on the 31st.
 * That arithmetic lives in `lib/format/date-presets.ts`, where it is testable
 * without a DOM — it is the half that goes wrong silently.
 * ═════════════════════════════════════════════════════════════════════════════
 */
function PresetColumn({
  onPick,
}: Readonly<{ onPick: (next: { start: string; end: string }) => void }>) {
  return (
    <div
      className="flex shrink-0 flex-row flex-wrap gap-1 border-b border-border pb-3 sm:w-36 sm:flex-col sm:flex-nowrap sm:border-b-0 sm:border-r sm:pb-0 sm:pr-3"
      data-slot="date-presets"
    >
      {rangePresets().map((preset) => (
        <Button
          key={preset.label}
          type="button"
          variant="ghost"
          size="sm"
          className="justify-start font-normal"
          onClick={() => onPick({ start: preset.start, end: preset.end })}
        >
          {preset.label}
        </Button>
      ))}
    </div>
  );
}

/**
 * The calendar's disabled matchers, or undefined when neither bound is given.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * AN ARRAY OF TWO MATCHERS, NEVER ONE OBJECT CARRYING BOTH KEYS.
 *
 * In react-day-picker, `{ before: X, after: Y }` is a `DateInterval` and
 * disables the days BETWEEN Y and X — the exact inverse of a bound. Written as
 * one object this would disable the whole window and leave everything outside
 * it selectable, which is the opposite of the rule and would look like the
 * calendar was simply broken.
 *
 * `[{ before: min }, { after: max }]` is two independent matchers: disable
 * anything earlier than `min`, and anything later than `max`. Verified against
 * v10 on 2026-09-12; the one-object form typechecks only when BOTH keys are
 * present, which is what caught this before it shipped.
 * ═════════════════════════════════════════════════════════════════════════════
 */
/**
 * The month the calendar OPENS on.
 *
 * react-day-picker opens on the CURRENT month unless given `defaultMonth`, and
 * this component used to give it nothing — so a stored date months away opened
 * on today's month, and the reader had to page back to the value they came to
 * change. It went unnoticed because "today" was the month every test used; the
 * day the clock moved on, fourteen tests failed at once (2026-11-11).
 *
 * In order:
 *   1. the stored value (a range passes its start, else its end);
 *   2. with none, the bound today lies OUTSIDE of — an event's window is the
 *      month the reader has come to pick in, and opening anywhere else shows a
 *      grid of disabled days;
 *   3. otherwise undefined: today, the library's own default.
 *
 * `defaultMonth`, not `month`: the reader still pages freely. The popover's
 * content mounts on each open, so this is re-read every time it opens.
 */
function openingMonth(
  value: string,
  min?: string,
  max?: string,
): Date | undefined {
  const selected = value ? parseDateTimeLocal(value) : null;
  if (selected) return selected;
  const now = new Date();
  if (min && now < startOfDay(min)) return startOfDay(min);
  if (max && now > endOfDay(max)) return startOfDay(max);
  return undefined;
}

/**
 * How many years past the current one the calendar can always reach.
 *
 * Events are set up months ahead, and a duration or a sales window sits inside
 * an event, so five years is generous for anything this product schedules —
 * while keeping the year dropdown a list a reader can scan.
 */
const YEARS_AHEAD = 5;

/**
 * The LAST month the calendar can navigate to (react-day-picker's `endMonth`).
 *
 * With the dropdown caption and no `endMonth`, react-day-picker ends navigation
 * at December of the CURRENT year — its documented default is "the last 100
 * years". So from late in a year, nobody could pick a date in the next one in
 * any picker in the product: the next-month arrow stopped at December and the
 * year dropdown had no next year in it (found 2026-11-11, with 2027 out of
 * reach for every event's own dates).
 *
 * At least `YEARS_AHEAD` past the current year, and further when any stored
 * date or bound lies beyond that — a value the reader must be able to SEE is
 * never outside the range they can navigate, and `openingMonth` may open on it.
 * The earliest month keeps the library's default, a hundred years back.
 */
function lastReachableMonth(...dates: (string | undefined)[]): Date {
  let last = new Date(new Date().getFullYear() + YEARS_AHEAD, 11, 1);
  for (const date of dates) {
    if (!date) continue;
    const day = startOfDay(date);
    if (day > last) last = new Date(day.getFullYear(), day.getMonth(), 1);
  }
  return last;
}

function boundsMatcher(min?: string, max?: string) {
  const matchers: ({ before: Date } | { after: Date })[] = [];
  if (min) matchers.push({ before: startOfDay(min) });
  if (max) matchers.push({ after: endOfDay(max) });
  return matchers.length > 0 ? matchers : undefined;
}

/**
 * Replaces the time on a `YYYY-MM-DDTHH:mm`, seeding today when the date half is
 * still empty — choosing a time before a date is meaningless, and refusing would
 * leave the columns inert with no explanation.
 */
function withTime(value: string, time: string): string {
  const base = value || `${todayLocal()}T00:00`;
  return `${base.slice(0, 11)}${time}`;
}

/**
 * LOCAL midnight. Never via `toISOString()`, which shifts by the offset.
 *
 * Reads only the DATE of a bound, so a `YYYY-MM-DDTHH:mm` bound disables the
 * same whole days a `YYYY-MM-DD` one does; its time is `clampToBounds`' job.
 */
function startOfDay(bound: string): Date {
  const [y, m, d] = bound.slice(0, 10).split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, 0, 0, 0, 0);
}

/** LOCAL end of day, so the bound's own day stays selectable. */
function endOfDay(bound: string): Date {
  const [y, m, d] = bound.slice(0, 10).split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, 23, 59, 59, 999);
}

function todayLocal(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
