"use client";

import { useState } from "react";

import { OperatorConfirmDialog } from "@/components/operator/confirm-dialog";
import { Button } from "@/components/ui/button";
import { formatRupiah } from "@/schema/points/transaction";

/**
 * The last step before points move (FR-083, FR-084).
 *
 * Every string here is fixed by the requirement and none of them is a
 * placeholder for a nicer phrasing: "SEND & GIVE POINTS", the question, "Not
 * anymore", "Sure, let's go!". They are the operator's own vocabulary from the
 * design, and a test pins each one — a copy edit here is a specification
 * change, not a tidy-up.
 *
 * The dialog states the amount and the NAME, because the two mistakes a cashier
 * actually makes at a counter are a mistyped figure and the wrong person's
 * ticket. Confirming "are you sure?" without either would catch neither.
 *
 * "Not anymore" closes and does nothing else (FR-084). It does not clear the
 * form, and this component owns no form state precisely so that it cannot: what
 * was entered is the parent's, and a cancel that wiped it would punish an
 * operator for checking.
 *
 * ## The amount is bold inside the sentence, and that is the design's point
 *
 * Design node 628-5168 sets the figure in bold white against the muted line
 * around it. This is the last moment a mistyped amount can be caught, and the
 * eye has to land on the number rather than read a paragraph to find it — so
 * the emphasis is load-bearing, not decoration.
 */
export function ConfirmSaleDialog({
  amount,
  visitorName,
  disabled = false,
  pending = false,
  onConfirm,
}: Readonly<{
  /** Decimal string. Rendered as FR-083 writes it: `Rp[amount]`. */
  amount: string;
  visitorName: string;
  disabled?: boolean;
  pending?: boolean;
  onConfirm: () => void;
}>) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        size="lg"
        className="w-full p-4.5 h-fit font-bold"
        disabled={disabled || pending}
        onClick={() => setOpen(true)}
      >
        {pending ? "Sending…" : "SEND & GIVE POINTS"}
      </Button>

      {/*
        The SHAPE and the two answers are the shared operator confirmation's
        (spec 028 research Decision 33) — the gate asks its question in the same
        dialog. What stays here is what only a sale says: the title, and the
        amount set in bold inside the sentence.
      */}
      <OperatorConfirmDialog
        open={open}
        title="Confirm Sales Details?"
        description={
          <>
            Confirm sale of{" "}
            <span className="font-bold text-white">{formatRupiah(amount)}</span>{" "}
            and award points to {visitorName}?
          </>
        }
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          setOpen(false);
          onConfirm();
        }}
      />
    </>
  );
}
