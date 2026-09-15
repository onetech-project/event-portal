"use client";

import { ChevronDown, ChevronUp } from "lucide-react";

import { columnWindow, wrapIndex } from "@/lib/format/time-columns";
import { cn } from "@/lib/utils";

/**
 * One endlessly scrolling column of a time picker (spec 027 FR-247).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE LIST TRAVELS UNDER THE SELECTION; THE SELECTION DOES NOT TRAVEL DOWN THE
 * LIST.
 *
 * That is what "always on center" means, and it is also what makes the behaviour
 * ASSERTABLE. A column that scrolled a long list and kept the chosen row visible
 * would need a pixel measurement to check — and under happy-dom every layout
 * measurement is 0, so such a test cannot fail. Here the centre is a fixed index
 * in a rendered window, and the value at that index is the value chosen.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * WRAPPING, not a bounded list. Past the last value the first follows, so a
 * wrong overshoot at the 12/01 or 59/00 boundary costs one nudge rather than a
 * scroll back through everything.
 */
/*
  Seven values — three either side of the selection.

  Chosen to fill the popover's height beside the CALENDAR, which is a day-name
  row plus six week rows. A shorter column left the right-hand side visibly
  stranded against a much taller left-hand side.

  It is the window's half-height, so it also decides which index is the centre:
  `shown[RADIUS]` is the selection, and the tests assert on that index rather
  than on a pixel offset.
*/
const RADIUS = 3;

/*
  ───────────────────────────────────────────────────────────────────────────────
  THE COLUMN SCALES WITH THE VIEWPORT, AND THAT FIXES TWO THINGS AT ONCE.

  At a fixed `w-12` the six columns of a range picker came to ~310px against a
  ~210px calendar. The time block was therefore the widest child, so the popover
  took ITS width and the calendar sat with an empty strip to its right — and on a
  320px screen the columns still overflowed.

  `clamp` makes the block narrower than the calendar on a phone, so the CALENDAR
  drives the popover's width and the strip disappears, while the desktop size is
  unchanged at the upper bound.

  Written once and shared by the option and the spacer: a padded slot must be
  exactly as wide and as tall as a real one, or the rows stop lining up — which
  is the whole reason the padding exists.
  ───────────────────────────────────────────────────────────────────────────────
*/
const CELL =
  "w-[clamp(1.75rem,7vw,3rem)] text-[clamp(0.6875rem,2.6vw,0.875rem)]";

export function TimeColumn<T>({
  options,
  value,
  onChange,
  label,
  wrap = true,
  render = (option) => String(option),
}: {
  options: readonly T[];
  value: T;
  onChange: (next: T) => void;
  /** Announced name — "Hour", "Minute", "AM or PM". */
  label: string;
  /**
   * Whether stepping past an end continues at the other one.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * TRUE FOR HOUR AND MINUTE, FALSE FOR AM/PM.
   *
   * Wrapping earns its place on a long column: correcting an overshoot at the
   * 12/01 or 59/00 boundary costs one nudge instead of a scroll back through
   * everything. On a TWO-option column there is nothing to travel — every step
   * lands on the other value, so "endless" and "toggle" are the same motion, and
   * presenting it as a scroll implies a list that does not exist.
   *
   * Bounded, the chevrons also become honest: the one pointing at the value you
   * already have is disabled rather than looping you back to where you started.
   * ───────────────────────────────────────────────────────────────────────────
   */
  wrap?: boolean;
  render?: (option: T) => string;
}) {
  const selectedIndex = Math.max(0, options.indexOf(value));
  const shown = columnWindow(options, selectedIndex, RADIUS);

  const step = (by: number) => {
    const next = wrap
      ? wrapIndex(selectedIndex, by, options.length)
      : Math.min(Math.max(selectedIndex + by, 0), options.length - 1);
    onChange(options[next]!);
  };

  // Only meaningful when bounded: a wrapping column can always go further.
  const atStart = !wrap && selectedIndex === 0;
  const atEnd = !wrap && selectedIndex === options.length - 1;

  return (
    <div
      // `h-full` + `justify-between` is what makes the column FILL the popover
      // rather than hugging its seven rows: the chevrons are pinned to the top
      // and bottom, and the values take the space between them.
      className="flex h-full flex-col items-center justify-between gap-1"
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        aria-label={`Previous ${label.toLowerCase()}`}
        disabled={atStart}
        className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
        onClick={() => step(-1)}
      >
        <ChevronUp aria-hidden className="size-4" />
      </button>

      {/*
        `onWheel` rather than a scroll container: there is nothing to scroll —
        the window is re-rendered around a new centre. A real overflow would
        fight the wrapping, because a scroll position has ends and this does not.
      */}
      <div
        className="flex flex-1 flex-col items-center justify-center"
        onWheel={(event) => {
          event.preventDefault();
          step(event.deltaY > 0 ? 1 : -1);
        }}
      >
        {shown.map((option, i) => {
          /*
            AN EMPTY SLOT IS A SPACER, NOT A CHOICE.

            A column shorter than the window is padded rather than repeated —
            AM/PM is two rows, not seven — and the padding is what keeps this
            column's chosen value on the SAME LINE as the hour's and the
            minute's. It must hold the row's height and nothing else: no role,
            no label, nothing focusable.
          */
          if (option === null) {
            return (
              <span
                key={i}
                aria-hidden
                className={cn(CELL, "py-0.5 text-center")}
              >
                {"\u00A0"}
              </span>
            );
          }

          /*
            The selection is found by VALUE rather than by position. The padding
            above restores "index `RADIUS` is the centre", but a value
            comparison stays correct if the window size ever changes, and no
            value appears twice in either shape.
          */
          const centre = option === value;
          return (
            <button
              // The INDEX is the key, not the value: the same value appears
              // twice in a window shorter than the option list, and a value key
              // would collide.
              key={i}
              type="button"
              role="option"
              aria-selected={centre}
              tabIndex={centre ? 0 : -1}
              onClick={() => onChange(option)}
              className={cn(
                CELL,
                "rounded-[6px] py-0.5 text-center tabular-nums transition-colors",
                centre
                  ? "bg-primary font-medium text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {render(option)}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        aria-label={`Next ${label.toLowerCase()}`}
        disabled={atEnd}
        className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
        onClick={() => step(1)}
      >
        <ChevronDown aria-hidden className="size-4" />
      </button>
    </div>
  );
}
