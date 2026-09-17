"use client";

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
import { useFormErrors } from "@/hooks/useFormErrors";
import { identifyVisitor } from "@/services/points/visitor/identify-visitor";

/** The one name this dialog has an error slot for (FR-016b): the box. */
const RENDERED = ["email"] as const;

/**
 * "COME JOIN US!" — where a visitor tells the board which email holds their
 * ticket (spec 029 FR-014–FR-021, design node 1524-29760).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE FIELD, AND NOTHING THAT LOOKS LIKE A SIGN-IN.
 *
 * No password, no code, no "remember me": the visitor identity is an assertion
 * (Constitution Principle XII), and a screen that dressed it as an account
 * would promise a protection that does not exist. The words are fixed by
 * contracts/frontend.md §7 and asserted by acceptance scenarios.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A REFUSAL KEEPS THE DIALOG OPEN WITH THE ADDRESS INTACT. The commonest
 * refusal is a typo in an address the visitor does have a ticket for, and
 * closing the dialog would make them type it again from memory. What it says
 * about the address goes under the box; anything else — a throttle, an outage —
 * goes to the dialog's own alert rather than being passed off as the address's
 * fault (FR-016b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SUCCESS TELLS THE BOARD, AND DOES NOT REFRESH THE ROUTE.
 *
 * It called `router.refresh()` until 2026-09-16. The refresh re-enters the
 * route, the board remounts, and its arrival state starts over — so a visitor
 * who had just identified themselves was thrown back to "How to Earn Points",
 * which an acceptance scenario caught. The cookie is already set by then, so
 * the board simply starts reading `/me`: `onIdentified` is that signal.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function IdentifyDialog({
  eventId,
  open,
  onClose,
  onIdentified,
}: Readonly<{
  eventId: string;
  open: boolean;
  onClose: () => void;
  /** The board now has a visitor to read a standing for. */
  onIdentified: () => void;
}>) {
  const [email, setEmail] = useState("");
  const refusal = useFormErrors({ rendered: RENDERED });
  const error = refusal.placed.email ?? null;
  const [pending, startTransition] = useTransition();

  function submit() {
    refusal.clear();
    startTransition(async () => {
      const result = await identifyVisitor(eventId, { email });
      if (result.status === "success") {
        onIdentified();
        onClose();
        return;
      }
      refusal.apply(result);
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gap-6 rounded-[24px] border bg-card p-6 sm:max-w-xl"
      >
        <div className="flex flex-col gap-2 text-center">
          <DialogTitle className="text-[18px] font-bold text-foreground">
            Welcome to the JIVE Challenge!
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-[19.5px] text-muted-foreground">
            Enter the email address associated with your e-ticket
          </DialogDescription>
        </div>

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="flex flex-col gap-6"
        >
          <FormErrorAlert errors={refusal.unplaced} />

          <Field label="Email address" error={error ?? undefined}>
            <Input
              type="email"
              name="email"
              autoComplete="email"
              placeholder="name@email.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              // The browser's own bubble would replace the two sentences the
              // spec fixes, so validation is ours (`noValidate` above).
              aria-invalid={error !== null}
              className="h-auto px-3 py-4"
            />
          </Field>

          <DialogFooter className="grid grid-cols-1 gap-3">
            <Button
              type="submit"
              // Disabled while EMPTY, so the first press is never spent on a
              // refusal the screen could see coming.
              disabled={email.trim() === "" || pending}
              className="h-11.75 rounded-[12px] font-semibold"
            >
              Continue
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11.75 rounded-[12px]"
              onClick={onClose}
            >
              Cancel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
