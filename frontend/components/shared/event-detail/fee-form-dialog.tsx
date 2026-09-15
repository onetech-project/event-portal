"use client";

import { FeeForm } from "@/components/super-admin/payment/fee-form";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FeeSurface } from "@/services/payment/save-event-fee";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * Create and edit a fee, in one dialog (spec 027 FR-257).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME CONTRACT AS THE TICKET AND PACKAGE DIALOGS.
 *
 * `fee` absent is CREATE, present is EDIT — no `mode` prop that could disagree
 * with the record (FR-246). It replaces a form that sat permanently beside the
 * table in a second column, which meant the table was never full width and an
 * empty form occupied a third of the tab whether or not anyone was editing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A GLOBAL FEE NEVER REACHES THIS DIALOG, AND THAT IS NOT THIS FILE'S DOING.
 *
 * `FeeTab` renders no edit control for a row whose `editable` is false, so a
 * platform fee has nothing to open (FR-228). The API refuses such a write
 * independently — rendering a control was never what granted access (FR-218) —
 * and both halves are required. Do not add a "read-only mode" here: absence is
 * the control, and a disabled form would advertise a capability no role holds.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `FeeForm` is reused rather than reimplemented: every rule it renders — which
 * types exist, what a percent means, which scope it writes — is the same rule
 * whether it sits in a dialog or on the platform-fees page.
 */
export function FeeFormDialog({
  fee,
  surface,
  open,
  onClose,
}: {
  /** ABSENT is create, PRESENT is edit. */
  fee?: FeeAdminView;
  surface: FeeSurface;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/*
        NO `DialogTitle` OF ITS OWN, and that is deliberate rather than an
        omission: `FeeForm` renders a Card with the very same heading, so a title
        here printed "Edit Service fee" twice, one above the other.

        The form's own header is kept rather than stripped, because it is what
        the platform-fees page shows too — removing it there to suit this dialog
        would move the duplication rather than end it. `DialogTitle` is instead
        supplied invisibly, so the dialog still has an accessible name.
      */}
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader className="sr-only">
          <DialogTitle>{fee ? `Edit ${fee.name}` : "Create fee"}</DialogTitle>
        </DialogHeader>

        {/*
          Keyed on the selection so the form's defaults follow the row — the same
          reason every other dialog in this feature is keyed.
        */}
        <FeeForm
          key={fee?.id ?? "new"}
          fee={fee ?? null}
          surface={surface}
          onDone={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}
