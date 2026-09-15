"use client";

import { FaShieldHalved } from "react-icons/fa6";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The last step before an operator's action takes effect — the till's and the
 * gate's (spec 027 FR-083; spec 028 FR-151, research Decision 33).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SHARED, AND THE WORDS ARE THE CALLER'S — EXCEPT THE TWO ANSWERS.
 *
 * It lives in `operator/` for the reason `OperatorSuccessModal` does: the gate
 * now ends exactly as the till does, and the confirmation in front of that
 * ending is the part that must not drift between them. The title and the
 * sentence are props, because a sale and an admission are not saying the same
 * thing. "Not anymore" and "Sure, let's go!" are fixed, because they are the
 * operator's vocabulary from the design (node 628-5168) and an operator moving
 * between workspaces should not meet two.
 *
 * It is deliberately NOT `ConfirmDestructiveDialog`: that one warns with a
 * triangle, says "Cancel", and stacks its buttons on a phone. Nothing here is
 * destructive, and the design draws equal-width answers side by side.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * CONTROLLED. It owns no state — the caller decides when it is open and what
 * a confirmation does — so it cannot disagree with the screen about either.
 * "Not anymore" calls `onCancel` and nothing else: what was entered is the
 * caller's, and a cancel that wiped it would punish an operator for checking.
 */
export function OperatorConfirmDialog({
  open,
  title,
  description,
  onConfirm,
  onCancel,
}: Readonly<{
  open: boolean;
  title: string;
  /** One sentence naming WHO and WHAT. A node, so a figure can be emphasised. */
  description: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}>) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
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
              {title}
            </DialogTitle>

            <DialogDescription className="text-[13px] leading-[19.5px] text-muted-foreground">
              {description}
            </DialogDescription>
          </div>
        </div>

        <DialogFooter className="grid grid-cols-2 gap-3">
          <Button
            type="button"
            variant="outline"
            className="h-11.75 rounded-[12px] border-border bg-background text-[14px] font-semibold text-foreground"
            onClick={onCancel}
          >
            Not anymore
          </Button>
          <Button
            type="button"
            className="h-11.75 rounded-[12px] text-[14px] font-semibold"
            onClick={onConfirm}
          >
            {"Sure, let's go!"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
