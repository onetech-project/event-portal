"use client";

import { Timer } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Field } from "@/components/ui/field";
import { DatePicker } from "@/components/ui/date-picker";
import { useFormErrors } from "@/hooks/useFormErrors";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";
import { toApiDateTime, toDateTimeLocal } from "@/lib/format";
import { setLeaderboardWindow } from "@/services/admin/leaderboard";

/**
 * "Set Event Time" — the leaderboard's duration (FR-131, design node 1583-314).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CHANGING THE WINDOW CHANGES NOTHING ELSE.
 *
 * It decides which ledger entries are COUNTED. No balance moves, no entry is
 * altered, no award is re-evaluated — and the dialog says so, because an admin
 * who thinks they are editing scores will hesitate to touch it mid-event, which
 * is exactly when it is safe to.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A dialog rather than a card on the page (moved 2026-09-03). The duration is
 * set once and then left alone, and as a permanent form above the ranking it
 * took the top of the screen away from the thing an admin actually came to
 * look at.
 */
export function EventTimeDialog({
  from: initialFrom,
  to: initialTo,
  eventStart,
  eventEnd,
}: Readonly<{
  from: string | null;
  to: string | null;
  /**
   * The event's own start and end, as the API sends them, or null when the page
   * could not read them.
   *
   * THE INSTANT, NOT A DAY, and the day is taken HERE rather than by the server
   * component that reads it. `2026-09-01T00:00:00+07:00` and
   * `2026-08-31T17:00:00Z` are the same moment, and slicing the first ten
   * characters of the second gives the day BEFORE the event opens — so the
   * calendar would disable the event's own first day wherever the API process
   * runs on UTC. `toDateTimeLocal` resolves it in the reader's zone, which is
   * the zone the calendar itself is drawn in, so the bounds and the days on
   * screen cannot disagree.
   *
   * NULL LEAVES THE CALENDAR UNBOUNDED rather than blocking the dialog: the
   * event read is a second request beside the ranking, and a duration an admin
   * came here to fix must not become unreachable because it failed. The API
   * refuses an out-of-range duration either way (clarified 2026-09-16), so the
   * rule survives the degraded case — it simply arrives a round trip later.
   */
  eventStart?: string | null;
  eventEnd?: string | null;
}>) {
  const router = useRouter();
  // Whose duration this is, from the address (spec 030 FR-032): the Admin's
  // event comes from their credential, a Super Admin's from the `[id]` the
  // board is at. A prop would restate the URL, and a restatement can disagree.
  const surface = useStaffEventSurface();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(toDateTimeLocal(initialFrom));
  const [to, setTo] = useState(toDateTimeLocal(initialTo));
  const [pending, startTransition] = useTransition();

  /*
    THE API NAMES WHICH END IT REFUSED, AND THAT END SAYS SO.

    A duration outside the event is refused under `from` or `to`. This read `to`
    alone and dropped the message for having a field map at all, so a refused
    START reached the admin as "The duration was not saved. Please try again." —
    no reason, and an invitation to press the same button (FR-016b, 2026-09-17).
    Both pickers are error slots now; anything else goes to the alert inside
    the form.
  */
  const errors = useFormErrors({ rendered: ["from", "to"] });

  const backwards = from !== "" && to !== "" && new Date(from) >= new Date(to);

  /*
    THE END CANNOT OPEN BEFORE THE START'S DAY, and the START is bounded by the
    event alone (clarified 2026-09-16).

    Deliberately asymmetric. Bounding the start by the chosen END as well would
    trap an admin moving the whole duration later: every start they reach for is
    disabled until they first clear an end they are about to replace. The
    backwards check below still catches the same-day case the calendar cannot —
    a start at 18:00 and an end at 09:00 on that one day are both legal picks.
  */
  const opensOn = dayOf(toDateTimeLocal(eventStart ?? null));
  const closesOn = dayOf(toDateTimeLocal(eventEnd ?? null));
  const startDay = dayOf(from);
  const endOpensFrom =
    opensOn && startDay
      ? startDay > opensOn
        ? startDay
        : opensOn
      : (startDay ?? opensOn);

  const save = () => {
    startTransition(async () => {
      errors.clear();

      const outcome = await setLeaderboardWindow(surface, {
        // Empty means UNBOUNDED on that side, which is a real setting — the
        // all-time ranking — rather than a field left blank.
        from: from === "" ? null : toApiDateTime(from),
        to: to === "" ? null : toApiDateTime(to),
      });

      if (outcome.status === "success") {
        setOpen(false);
        router.refresh();
        return;
      }
      errors.apply(outcome);
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A reopened dialog starts clean: the last refusal was about values
        // the admin may since have changed.
        errors.clear();
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            className="dark:bg-white/5 bg-muted p-5"
          >
            <Timer aria-hidden className="size-4" />
            Set Event Time
          </Button>
        }
      />

      <DialogContent className="sm:max-w-md">
        <DialogTitle>Set Time</DialogTitle>

        <DialogDescription>
          Set the start and end times for the leaderboard. This controls the
          countdown timer shown on the visitor page. The duration has to fall
          inside the event&apos;s own dates.
        </DialogDescription>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          aria-label="Leaderboard duration"
          className="space-y-4"
        >
          <FormErrorAlert errors={errors.unplaced} />

          <Field label="Start Time" error={errors.placed.from}>
            <DatePicker
              type="single"
              value={from}
              onChange={setFrom}
              min={opensOn}
              max={closesOn}
            />
          </Field>

          <Field
            label="End Time"
            error={
              backwards
                ? "The end must come after the start."
                : errors.placed.to
            }
          >
            <DatePicker
              type="single"
              value={to}
              onChange={setTo}
              min={endOpensFrom}
              max={closesOn}
            />
          </Field>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || backwards}>
              {pending ? "Saving…" : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The `YYYY-MM-DD` half of a `YYYY-MM-DDTHH:mm` value, or undefined for "". */
function dayOf(value: string): string | undefined {
  return value === "" ? undefined : value.slice(0, 10);
}
