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
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { DateTimePicker } from "@/components/ui/date-time-picker";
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
}: Readonly<{ from: string | null; to: string | null }>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(toDateTimeLocal(initialFrom));
  const [to, setTo] = useState(toDateTimeLocal(initialTo));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const backwards = from !== "" && to !== "" && new Date(from) >= new Date(to);

  const save = () => {
    startTransition(async () => {
      setMessage(null);

      const outcome = await setLeaderboardWindow({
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
      setMessage(
        outcome.fieldErrors?.to ??
          outcome.message ??
          "The duration was not saved. Please try again.",
      );
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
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
          Set the start and end times for the leaderboard. This decides which
          points are counted — it moves no points and changes no history.
        </DialogDescription>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          aria-label="Leaderboard duration"
          className="space-y-4"
        >
          {message ? <StatusAlert>{message}</StatusAlert> : null}

          <Field
            label="Start Time"
            hint="Leave empty to count from the beginning."
          >
            <DateTimePicker value={from} onChange={setFrom} />
          </Field>

          <Field
            label="End Time"
            error={backwards ? "The end must come after the start." : undefined}
            hint="Leave empty to count up to now."
          >
            <DateTimePicker value={to} onChange={setTo} />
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
