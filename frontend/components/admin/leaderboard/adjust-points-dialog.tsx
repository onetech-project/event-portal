"use client";

import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useFormErrors } from "@/hooks/useFormErrors";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";
import { adjustVisitorPoints } from "@/services/points/adjust-visitor-points";

/**
 * Whether this deduction would take the balance below zero (FR-110, amended
 * 2026-09-11).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EXPORTED AND PURE SO THE BOUNDARY CAN BE TESTED AT ALL.
 *
 * The rule is "must not EXCEED": deducting EXACTLY the balance is allowed and
 * lands on zero, which is the correction an organiser makes most often. `>`
 * rather than `>=` IS the rule, and an off-by-one here refuses the common case
 * while passing every "way too much" test.
 *
 * It lives outside the component because the direction is chosen through a Base
 * UI `Select`, and that control cannot be driven in jsdom from inside this
 * dialog — the popup does not open under `user.click`, so a rendered test can
 * never reach the deduct branch. Testing the rule directly is the difference
 * between pinning the boundary and hoping. The rendered warning is covered in a
 * real browser by `event-admin.spec.ts`, which is the tier that can.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A COURTESY, NOT THE RULE. The endpoint enforces the same thing, and it has
 * to: the figure shown is a snapshot from when the dialog opened, so points can
 * move while it is on screen and an amount accepted here can still be refused.
 */
export function exceedsBalance(
  sign: "add" | "deduct",
  amount: string,
  balance: string,
): boolean {
  if (sign !== "deduct") return false;
  const magnitude = Number(amount);
  const current = Number(balance);
  if (!Number.isFinite(magnitude) || !Number.isFinite(current)) return false;
  return magnitude > current;
}

/**
 * Whose points are being moved, and what they stand at. Null closes the dialog.
 *
 * `points` IS THE VISITOR'S BALANCE, carried on the row the dialog was opened
 * from (research Decision 19; revised 2026-09-11).
 *
 * It was the row's IN-WINDOW figure until the deduction cap arrived. The cap
 * measures against the balance — that is the quantity that would go below zero
 * — and the number displayed has to be the number the cap uses, or an admin is
 * refused an amount the screen just accepted. The two are identical until
 * somebody narrows the window with "Set Event Time", which is most events.
 *
 * Still carried on the row rather than fetched: a separate lookup would need a
 * route, a seeded permission and a loading state before the dialog could
 * validate anything.
 */
export type AdjustTarget = {
  email: string;
  username: string;
  /** A SNAPSHOT taken when the dialog opened — see the note above the line. */
  points: string;
} | null;

/**
 * Adjusting one visitor's points, from the leaderboard (spec 027 FR-223).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE NUMBER TYPED HERE IS THE MOVEMENT, NOT THE NEW SCORE.
 *
 * The design drew "New Total Points" (node `1568-31132`) and it was WITHDRAWN.
 * A target has to name WHICH total — the board shows points earned inside the
 * event window (FR-127), the balance is all-time, and no console screen shows
 * the balance at all. It is also read-modify-write on a board that moves during
 * an event. A delta has neither problem, and what reaches the ledger is exactly
 * what was typed.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NOTHING IS EDITED OR DELETED. The API appends an ADMIN_ADJUSTMENT naming the
 * acting admin; every entry that produced the old figure is still there beside
 * it (Principle XI).
 *
 * A CLOSED event window means the board will NOT move — the entry carries
 * today's time and a finished window excludes it. That is correct: the ranking
 * is measuring a period that is over. The balance still changes.
 */
export function AdjustPointsDialog({
  target,
  onClose,
}: Readonly<{ target: AdjustTarget; onClose: () => void }>) {
  const router = useRouter();
  // WHICH EVENT'S visitor, from the address (spec 030 FR-032). Read here rather
  // than passed down: the podium and the table both mount this dialog, and a
  // value threaded through each is two places to hand it the wrong event.
  const surface = useStaffEventSurface();
  const [sign, setSign] = useState<"add" | "deduct">("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  /*
    THE AMOUNT AND THE REASON ARE ERROR SLOTS; EVERYTHING ELSE IS THE ALERT.

    This read `reason`, `amount` and `email` in turn and showed the first — and
    the API's balance refusal is filed under `delta`, which it never read, so a
    deduction refused because the balance moved while the dialog was open read
    "The adjustment was not saved. Please try again." (FR-016b, 2026-09-17). The
    action now maps `delta` onto `amount`, and a name with no input here — the
    visitor's `email` — lands in the alert inside the form rather than nowhere.
  */
  const errors = useFormErrors({ rendered: ["amount", "reason"] });

  /*
    THE CALLER KEYS THIS COMPONENT BY VISITOR, which is what resets it.

    Without a reset the previous visitor's amount and reason sit in the boxes
    when the next dialog opens — the way one correction gets applied twice, to
    two different people. An effect watching `target` would do it too, but
    setting state synchronously inside an effect cascades a render and the
    linter refuses it. A key is the React-shaped answer: a new visitor is a new
    instance, and fresh state costs nothing to arrange.
  */
  const magnitude = Number(amount);
  const amountValid =
    amount.trim() !== "" && Number.isFinite(magnitude) && magnitude > 0;
  const reasonValid = reason.trim() !== "";

  const overdrawn =
    amountValid && exceedsBalance(sign, amount, target?.points ?? "0");

  const save = () => {
    if (!target) return;
    startTransition(async () => {
      errors.clear();
      const outcome = await adjustVisitorPoints(surface, {
        email: target.email,
        amount: amount.trim(),
        sign,
        reason,
      });

      if (outcome.status === "success") {
        onClose();
        router.refresh();
        return;
      }
      errors.apply(outcome);
    });
  };

  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>Edit Visitor Points</DialogTitle>

        {/*
          NAMES THE VISITOR. A page of identical dialogs is indistinguishable to
          a screen reader otherwise, and the one thing a reader must be sure of
          before pressing Save is whose points are about to move.
        */}
        <DialogDescription>
          Modifying total accumulated points for{" "}
          <span className="font-medium text-foreground">
            {target?.username || target?.email}
          </span>
          .
        </DialogDescription>

        {/*
          THE FIGURE FROM THE ROW BEHIND THIS DIALOG — a SNAPSHOT, deliberately.

          The board holds an open stream and moves during an event. A number
          changing under an admin mid-edit is worse than one a moment stale, and
          correctness does not depend on it: the amount typed is a DELTA, so a
          movement arriving between opening and Save shifts the result by that
          movement rather than producing an error. DO NOT wire this to the
          stream — it would put a second live consumer on a cached surface to
          show a number already on the page.

          `--success` via `text-success`, not a literal green: an event injects
          its own brand colour, and points elsewhere render in that accent while
          refusals render in `destructive`. This is a third role and it needs a
          token of its own.
        */}
        <p className="text-sm text-muted-foreground">
          Current points:{" "}
          <span className="font-semibold text-success">
            {Number(target?.points ?? 0).toLocaleString("en-US")}
          </span>
        </p>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          aria-label="Adjust visitor points"
          className="space-y-4"
        >
          <FormErrorAlert errors={errors.unplaced} />

          <div className="flex gap-3">
            <Field label="Action" className="w-40 shrink-0">
              {/*
                The DIRECTION lives here and nowhere else. The value box refuses
                a minus sign, because "deduct 5" would otherwise have two
                encodings and "− with -5" no defensible reading at all.

                It DEFAULTS TO ADD, which is a recorded decision rather than an
                oversight (clarification 2026-09-10): an admin who means to
                deduct and does not touch this adds instead, doubling the error.
                Accepted for the click it saves on the common case.
              */}
              <Select
                value={sign}
                onValueChange={(next) => setSign(next as "add" | "deduct")}
              >
                <SelectTrigger aria-label="Direction" className="w-full">
                  <SelectValue>
                    {sign === "add" ? "Plus (+)" : "Minus (-)"}
                  </SelectValue>
                </SelectTrigger>
                {/*
                  `alignItemWithTrigger={false}`, matching every other Select in
                  this console. Base UI's default aligns the popup to the SELECTED
                  item, which is not what any of these want.
                */}
                <SelectContent alignItemWithTrigger={false} align="start">
                  <SelectItem value="add">Plus (+)</SelectItem>
                  <SelectItem value="deduct">Minus (-)</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field
              label="Amount"
              className="flex-1"
              error={errors.placed.amount}
            >
              <Input
                aria-label="Points"
                aria-invalid={overdrawn || undefined}
                placeholder="Enter amount"
                // Where an admin wants to start typing, as `tenant-form` does
                // with its name field.
                autoFocus
                inputMode="numeric"
                // No `min` attribute: it is inert on a text input, since the
                // browser only enforces it for `type="number"`. The
                // positive-number rule is the regex below plus the disabled
                // Save button.
                value={amount}
                onChange={(event) =>
                  // Strip anything that is not a digit or a decimal point. A
                  // minus typed here is dropped rather than refused later: the
                  // selector is the only place a direction is expressed.
                  setAmount(event.target.value.replace(/[^\d.]/g, ""))
                }
              />
            </Field>
          </div>

          {overdrawn ? (
            /*
              The design's wording, verbatim (node `2398-2992`). `role="alert"`
              so it is announced when it appears — a message that only turns red
              tells a sighted reader and nobody else.
            */
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
            >
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              Warning: The number of points deducted must not exceed the current
              total points.
            </p>
          ) : null}

          {/*
            `required` renders the mandatory marker AND announces it (spec 011
            US1-AS3). A literal asterisk in the label would draw the design's red
            star and tell assistive technology nothing, which is the half that
            matters and the half you cannot see by looking.
          */}
          <Field
            label="Reason for adjustment"
            required
            error={errors.placed.reason}
          >
            {/*
              REQUIRED (FR-111, amended). An adjustment is the one movement in
              the ledger built from nothing but an admin's judgement — a sale has
              its transaction, a booth award has its booth, and this has only the
              sentence typed here.
            */}
            <Textarea
              aria-label="Reason"
              placeholder="Explain why points are changing…"
              className="bg-background!"
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !amountValid || !reasonValid || overdrawn}
            >
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
