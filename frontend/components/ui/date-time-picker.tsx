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
import {
  formatDateTimeLocal,
  mergeDateAndTime,
  parseDateTimeLocal,
} from "@/lib/format/date-time-local";
import { cn } from "@/lib/utils";

/** Every half hour of the day, as `HH:mm`. */
const TIMES = Array.from({ length: 48 }, (_, i) => {
  const hours = String(Math.floor(i / 2)).padStart(2, "0");
  return `${hours}:${i % 2 === 0 ? "00" : "30"}`;
});

/**
 * A date and a time, in ONE field (design nodes 1583-314 and 1583-1240).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE CONTROL, NOT TWO. THAT IS THE DESIGN AND ALSO THE BETTER SHAPE.
 *
 * The first version put a calendar button beside a `<input type="time">`, which
 * read as two settings and let the time be edited while the date was empty —
 * a state that produces no valid value. The design shows a single field reading
 * `27/08/2026, 09.00`, opening a popover with the calendar and a scrollable
 * list of times beside it. Choosing either updates the one value.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It speaks the SAME `YYYY-MM-DDTHH:mm` string an `<input type="datetime-local">`
 * produces, so it drops in where one was and no call site gains a timezone
 * conversion: `toApiDateTime` / `toDateTimeLocal` already convert between that
 * shape and the API's. An empty string means UNSET and stays reachable, because
 * for the leaderboard's window an empty bound is a real setting.
 *
 * Half-hourly rather than every minute. 48 rows can be scanned; 1440 cannot, and
 * an event boundary has never wanted 09:07.
 */
export function DateTimePicker({
  value,
  onChange,
  id,
  disabled = false,
}: Readonly<{
  /** `YYYY-MM-DDTHH:mm`, or "" for unset. */
  value: string;
  onChange: (next: string) => void;
  id?: string;
  disabled?: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const parsed = parseDateTimeLocal(value);
  const time = value.slice(11, 16);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            id={id}
            disabled={disabled}
            className="w-full justify-between font-normal"
          >
            {parsed
              ? formatDateTimeLocal(parsed, time)
              : "Pick a date and time"}
            <CalendarIcon aria-hidden className="size-4 opacity-60" />
          </Button>
        }
      />

      <PopoverContent className="flex flex-row w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={parsed ?? undefined}
          captionLayout="dropdown"
          onSelect={(date) => {
            if (!date) return;
            // The TIME is preserved across a date change. Picking a new day must
            // not silently reset an end time back to midnight, which is what
            // taking the calendar's own `Date` wholesale would do — it arrives
            // at 00:00.
            onChange(mergeDateAndTime(date, value));
          }}
        />

        {/*
          A listbox, not a `<select>`: the design shows the times beside the
          calendar rather than behind a second click, and a native select on a
          desktop browser is a dropdown no matter how it is styled.
        */}
        <div
          role="listbox"
          aria-label="Time"
          className="max-h-75 w-28 overflow-y-auto border-l border-border p-2"
        >
          {TIMES.map((option) => (
            <button
              key={option}
              type="button"
              role="option"
              aria-selected={option === time}
              // Choosing a time before a date is meaningless, so the first pick
              // seeds today rather than refusing — the calendar beside it is
              // then showing the month the operator is about to correct.
              onClick={() => {
                const base = value || `${todayLocal()}T00:00`;
                onChange(`${base.slice(0, 11)}${option}`);
                setOpen(false);
              }}
              className={cn(
                "w-full rounded-[6px] px-2 py-1.5 text-center text-sm tabular-nums transition-colors hover:bg-accent",
                option === time && "bg-primary text-primary-foreground",
              )}
            >
              {option}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Today as `YYYY-MM-DD`, in LOCAL time — never through `toISOString()`. */
function todayLocal(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
