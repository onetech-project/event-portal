"use client";

import { FaShieldHalved } from "react-icons/fa6";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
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

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          showCloseButton={false}
          className="gap-6 rounded-[24px] border border-border bg-card p-6 shadow-[0_20px_20px_rgba(0,0,0,0.5)]"
        >
          <div className="flex flex-col items-center gap-4">
            <span
              aria-hidden
              className="flex size-16 items-center justify-center rounded-full bg-primary/10 text-[28px] text-primary"
            >
              <FaShieldHalved />
            </span>

            <div className="flex flex-col gap-2 text-center">
              <DialogTitle className="text-[18px] font-bold text-foreground">
                Confirm Sales Details?
              </DialogTitle>

              <DialogDescription className="text-[13px] leading-[19.5px] text-muted-foreground">
                Confirm sale of{" "}
                <span className="font-bold text-white">
                  {formatRupiah(amount)}
                </span>{" "}
                and award points to {visitorName}?
              </DialogDescription>
            </div>
          </div>

          <DialogFooter className="grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-11.75 rounded-[12px] border-border bg-background text-[14px] font-semibold text-foreground"
              onClick={() => setOpen(false)}
            >
              Not anymore
            </Button>
            <Button
              type="button"
              className="h-11.75 rounded-[12px] text-[14px] font-semibold"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {"Sure, let's go!"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
