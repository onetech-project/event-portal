"use client";

import { AlertTriangle } from "lucide-react";
import { type ReactNode } from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The one confirmation for anything that deletes or deactivates (FR-185).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT REPLACED `window.confirm`, AND THAT IS A CORRECTNESS CHANGE.
 *
 * Three super-admin deletes — an event, a ticket type, a package — guarded
 * themselves with `window.confirm`. Playwright DISMISSES a native dialog by
 * default and this suite registers no `page.on("dialog")` handler anywhere, so
 * those guards were never exercised by a browser test: the acceptance suite
 * could not click through them, and could not prove they refused either. A real
 * dialog is testable, which is the reason for this rather than the styling.
 *
 * It is also unstyled and blocking, but those were never the expensive part.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * In `components/shared/` because two workspaces need it — admin voids a sale
 * and deactivates a tenant, super-admin deletes events, ticket types and fees.
 * NOT in `components/ui/`, which holds generated shadcn primitives and earns its
 * lint exemptions by holding nothing else.
 *
 * Distinct from `components/tenant/transaction/confirm-dialog.tsx`, which is the
 * till's last step before points move and whose copy is fixed by FR-083 and
 * FR-084. That one confirms a thing being DONE; this one confirms a thing being
 * UNDONE, and merging them would give one component two vocabularies.
 */
export function ConfirmDestructiveDialog({
  open,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending = false,
  error = [],
  onConfirm,
  onCancel,
}: Readonly<{
  open: boolean;
  title: string;
  /**
   * What happens, in the caller's own words. A node, not a string, so a caller
   * can emphasise the name of the thing being acted on — which is the part a
   * reader checks before pressing the button.
   */
  description: ReactNode;
  /**
   * The confirming button's words. Required rather than defaulted to "Delete":
   * several of these do not delete anything, and a shared default is how a
   * dialog ends up promising an erasure that never happens.
   */
  confirmLabel: string;
  pendingLabel?: string;
  pending?: boolean;
  /**
   * Why the confirmed action was REFUSED — `useFormErrors().unplaced`, or `[]`.
   *
   * Shown INSIDE this dialog, because this dialog is still open when the refusal
   * arrives: the tenant and booth headers rendered theirs on the page behind it,
   * under the backdrop, where a pressed "Yes, deactivate" appeared to do nothing
   * (FR-016b, 2026-09-17).
   */
  error?: readonly string[];
  onConfirm: () => void;
  onCancel: () => void;
}>) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onCancel())}
    >
      {/*
        No header close button: the two footer controls are the only ways out,
        and both are labelled. An X in the corner of a destructive confirmation
        reads as a third option whose meaning nobody is sure of.
      */}
      <DialogContent className="sm:max-w-sm p-0" showCloseButton={false}>
        <DialogHeader className="flex flex-col items-center gap-4 text-center p-4">
          <span
            aria-hidden
            className="flex size-12 items-center justify-center rounded-full border border-destructive/20 bg-destructive/10 text-destructive"
          >
            <AlertTriangle className="size-6" />
          </span>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <FormErrorAlert errors={error} className="mx-4 w-auto" />
        <DialogFooter className="mx-0 mb-0 gap-3 sm:justify-center">
          <Button
            type="button"
            variant="outline"
            className="flex-1 py-4"
            onClick={onCancel}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="flex-1 py-4"
            onClick={onConfirm}
            disabled={pending}
          >
            {pending ? (pendingLabel ?? "Working…") : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
