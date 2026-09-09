"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { adjustBalance } from "@/services/admin/ledger";

/**
 * Correcting a visitor's balance (FR-110 to FR-114).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THERE IS NO CAP HERE, AND THAT IS THE REQUIREMENT.
 *
 * Any amount, either direction, no approval step (FR-110). A control that
 * refused a large correction would refuse the case corrections exist for — an
 * award mis-keyed by two orders of magnitude — and the safeguard is
 * accountability instead: every adjustment is an append-only entry naming the
 * admin who made it, sitting beside the movement it corrects.
 *
 * So the only things validated are that a number was entered and that it is not
 * zero. A zero adjustment writes an entry that changes nothing, which is noise
 * in an audit trail rather than a correction.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function AdjustDialog({ email }: Readonly<{ email?: string }>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(email ?? "");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Signed on purpose: "-20" is the ordinary case, not an edge one.
  const malformed =
    delta.trim() !== "" && !/^-?\d+(\.\d{1,2})?$/.test(delta.trim());
  const zero = delta.trim() !== "" && !malformed && Number(delta) === 0;
  const ready =
    target.trim() !== "" && delta.trim() !== "" && !malformed && !zero;

  const submit = () => {
    startTransition(async () => {
      setFieldErrors({});
      setMessage(null);

      const outcome = await adjustBalance({
        email: target.trim(),
        delta: delta.trim(),
        reason: reason.trim() === "" ? undefined : reason.trim(),
      });

      if (outcome.status === "success") {
        setOpen(false);
        setDelta("");
        setReason("");
        router.refresh();
        return;
      }
      if (outcome.fieldErrors) {
        setFieldErrors(outcome.fieldErrors as Record<string, string>);
      }
      if (outcome.message) setMessage(outcome.message);
    });
  };

  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Adjust a balance
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Adjust a balance</DialogTitle>
          <DialogDescription>
            This writes a new entry in the history. It never edits the movement
            it corrects.
          </DialogDescription>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
            aria-label="Adjust balance"
            className="space-y-4"
          >
            {message ? <StatusAlert>{message}</StatusAlert> : null}

            <Field
              label="Visitor email"
              required
              error={fieldErrors.email}
              hint="The address the points belong to."
            >
              <Input
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                autoCapitalize="none"
                spellCheck={false}
              />
            </Field>

            <Field
              label="Points"
              required
              error={
                fieldErrors.delta ??
                (malformed
                  ? "Enter a number, positive or negative."
                  : zero
                    ? "An adjustment of zero changes nothing."
                    : undefined)
              }
              hint="Negative takes points away. There is no limit either way."
            >
              <Input
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                inputMode="text"
                placeholder="-20"
                className="tabular-nums"
              />
            </Field>

            <Field
              label="Reason"
              hint="Optional, and shown on the movement. Worth writing — it is what makes this reviewable later."
            >
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending || !ready}>
                {pending ? "Adjusting…" : "Adjust"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
