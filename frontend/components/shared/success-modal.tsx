"use client";

import { Check } from "lucide-react";
import { useEffect } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * How long the confirmation stays up before the caller is taken onwards.
 *
 * Three seconds is long enough to read and short enough that nobody waits for
 * it — which is why there is no control to dismiss it.
 */
const DISMISS_AFTER_MS = 3000;

/**
 * What an operator sees once points have moved — the till's and the booth's.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * SHARED, AND THE WORDS ARE THE CALLER'S.
 *
 * Both workspaces end the same way and must LOOK the same way, but they are not
 * saying the same thing: the till confirms a sale, the booth confirms an award.
 * The copy is therefore a prop and the behaviour is not — the timer, the absence
 * of any control, and the green that is deliberately not the brand colour are
 * fixed here so one workspace cannot drift from the other.
 *
 * IN `shared/` SINCE SPEC 029, AND RENAMED WITH THE MOVE. It was
 * `operator/success-modal.tsx` while the till, the booth and the gate were its
 * only callers. The visitor's story mission ends the same way — a confirmation
 * with nothing to press, then back to where the person came from (FR-048,
 * research R20) — and a visitor is not an operator, so the shape all four share
 * belongs where two audiences may reach it.
 *
 * It lived in `operator/` for the reason `VisitorCard` and `BackHeading` do:
 * more than one workspace shows it, and the part that must not drift is the
 * part they share.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Neither caller states a FIGURE, and the till's must not: the amount was
 * discarded before the response was built (FR-090), and this modal is where a
 * well-meant "Rp50.000 recorded" would otherwise appear.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO BUTTON. IT LEAVES BY ITSELF, AFTER THREE SECONDS.
 *
 * Design node 1777-2410 draws no control, and a modal with no control and no
 * outside dismissal would strand the operator — so the timer is not a flourish,
 * it is the only exit and the design does not work without it. It still lands
 * where FR-085 requires: back at the scanner, where the next customer starts.
 *
 * Three seconds is long enough to read one sentence and short enough that the
 * queue does not notice. A till left showing a stale confirmation is a till
 * whose next operator believes a sale has just happened, which is the failure
 * this is timed against.
 *
 * The points figure went with the button. It was the one number this screen was
 * allowed to state, and the design does not state it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function SuccessModal({
  open,
  title,
  description,
  onDone,
}: Readonly<{
  open: boolean;
  /** e.g. "Success!" — short, and the same in both workspaces today. */
  title: string;
  /** The one sentence this workspace is confirming. Never a figure. */
  description: string;
  onDone: () => void;
}>) {
  /*
   * Armed by `open`, and cleared on the way out.
   *
   * Without the cleanup a modal that opened, closed and reopened would leave
   * the first timer running, and the second confirmation would be cut short by
   * a timer belonging to a sale that finished a moment ago.
   */
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(onDone, DISMISS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [open, onDone]);

  return (
    <Dialog open={open} onOpenChange={() => undefined} disablePointerDismissal>
      <DialogContent
        showCloseButton={false}
        className="gap-0 rounded-[24px] border border-success bg-card p-6 shadow-[0_20px_20px_rgba(0,0,0,0.5)]"
      >
        <div className="flex flex-col items-center gap-4 pb-3">
          <span
            aria-hidden
            className="flex size-16 items-center justify-center rounded-full bg-success/10 text-success"
          >
            <Check className="size-7" strokeWidth={3} />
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
      </DialogContent>
    </Dialog>
  );
}
