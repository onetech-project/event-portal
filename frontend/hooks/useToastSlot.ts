"use client";

import { useCallback, useId, useMemo, useRef } from "react";
import { toast } from "sonner";

/**
 * One toast at a time for one caller — a form's refusal, a card's answer, a
 * picker's rejection (spec 026 FR-016b, amended 2026-09-24).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY TOAST GETS A FRESH ID. REUSING ONE ACROSS A DISMISSAL LOSES THE TOAST.
 *
 * The obvious shape — one fixed id per caller, `toast.dismiss(id)` on a new
 * press, `toast.error(…, { id })` when the answer arrives — silently drops the
 * answer when it is FAST. Sonner delivers a dismissal to the Toaster two
 * animation frames late, and the Toaster then marks whichever toast holds that
 * id as deleted: a refusal created in between is the one it deletes. Measured
 * in the acceptance suite on 2026-09-24: the availability check answers in a
 * millisecond, and every Buy Ticket refusal vanished before it painted, while
 * slower writes on the same code path showed theirs.
 *
 * Reusing the id WITHOUT dismissing is no better. An update in place keeps the
 * old toast's timer, so the new sentence can disappear a moment after it
 * arrives.
 *
 * So `next()` dismisses the previous toast and hands out an id nothing has
 * ever dismissed. A second answer still REPLACES the first rather than
 * stacking under it; the first simply animates out as the second arrives.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function useToastSlot(): {
  /** Dismisses the slot's current toast and returns a fresh id for the next. */
  next: () => string;
  /** Dismisses the slot's current toast, if it has one. */
  dismiss: () => void;
} {
  const base = useId();
  const count = useRef(0);
  const current = useRef<string | null>(null);

  const dismiss = useCallback(() => {
    if (current.current !== null) toast.dismiss(current.current);
    current.current = null;
  }, []);

  const next = useCallback(() => {
    dismiss();
    count.current += 1;
    current.current = `toast-${base}-${count.current}`;
    return current.current;
  }, [base, dismiss]);

  return useMemo(() => ({ next, dismiss }), [next, dismiss]);
}
