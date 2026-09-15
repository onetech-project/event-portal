"use client";

import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";

/**
 * The DATE RANGE filter, on the Attendance Overview's page header (spec 028
 * FR-264, FR-240).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * THIS FILE OWNS THE ADDRESS; `DatePicker` OWNS THE CONTROL.
 *
 * The same split as `event-filter.tsx` and for the same reason: the picker is
 * used by four forms that write to a react-hook-form field and by this one
 * surface that writes to the URL. A picker that knew about `useSearchParams`
 * would be unusable inside a dialog, and a form field that knew about the
 * address bar would be a different component wearing the same name.
 *
 * **No picker in the tree was wired to a URL parameter before this one.** The
 * template is `event-filter.tsx`, not any existing date control.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * IT APPLIES ON A PICK, NOT ON A SUBMIT (FR-264). The summary cards and the rows
 * narrow the moment the second end is chosen. There is no Apply button to
 * forget, which also means there is no state in which the control shows one
 * range and the list shows another.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ADDRESS CARRIES DAYS (`YYYY-MM-DD`), THE PICKER SPEAKS `…THH:mm`.
 *
 * The API accepts either and WIDENS a bare `end_date` to the end of that day
 * (`parseBound`), so sending the day is both shorter and more forgiving than
 * sending `T23:59` — a reader who hand-edits the URL to `end_date=2026-09-10`
 * gets the whole of the 10th rather than a window that stops a minute early.
 *
 * It also keeps the address readable, which matters for a parameter whose whole
 * purpose is to survive being pasted into a message.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function DateRangeFilter({
  start,
  end,
}: Readonly<{
  /** `YYYY-MM-DD` from the address, or undefined when absent. */
  start: string | undefined;
  end: string | undefined;
}>) {
  const router = useRouter();
  const pathname = usePathname();
  const parameters = useSearchParams();
  const [, startTransition] = useTransition();

  function write(next: { start: string; end: string }) {
    const updated = new URLSearchParams(parameters.toString());

    // BOTH ENDS MOVE TOGETHER, INCLUDING WHEN THEY ARE CLEARED. A half-applied
    // range — a start with no end — reaches the API as an open-ended window,
    // which is a different filter from the one the control appears to show.
    const from = next.start.slice(0, 10);
    const to = next.end.slice(0, 10);
    if (from && to) {
      updated.set("start_date", from);
      updated.set("end_date", to);
    } else {
      updated.delete("start_date");
      updated.delete("end_date");
    }

    // ALWAYS. Page 4 of the old window is rarely page 4 of the new one, and is
    // frequently past the end of it — which serves an empty table that reads as
    // "no results" rather than as "you are past the last page".
    updated.delete("page");

    const query = updated.toString();
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname);
    });
  }

  const applied = Boolean(start && end);

  return (
    <div className="flex w-full items-center gap-2 sm:w-auto">
      <DatePicker
        type="range"
        presets
        time={false}
        start={start ? `${start}T00:00` : ""}
        end={end ? `${end}T23:59` : ""}
        onChange={write}
        placeholder="All dates"
        className="w-full sm:w-72"
      />
      {/*
        THE CLEAR IS A SEPARATE CONTROL, not a "clear" row inside the popover.

        Restoring the full list is the one action a reader takes without wanting
        to see a calendar first, and burying it behind opening the picker makes
        the most common correction the slowest one. It renders only when there
        IS something to clear, so it never occupies space as a dead button.
      */}
      {applied ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Clear the date range"
          onClick={() => write({ start: "", end: "" })}
        >
          <X aria-hidden className="size-4" />
        </Button>
      ) : null}
    </div>
  );
}
