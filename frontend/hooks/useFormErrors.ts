"use client";

import { useState } from "react";

import { useToastSlot } from "@/hooks/useToastSlot";
import { toastRefusal } from "@/lib/client/toast-refusal";
import { type Refusal, splitFormErrors } from "@/lib/form-errors";

/**
 * A form's refusal, held and split (frontend-architecture-refactor FR-016b,
 * FR-016c; contracts/refusals.md §3a).
 *
 * The form passes the names it renders an error slot for, and — where it keeps
 * its errors somewhere of its own, as React Hook Form does — a `place` callback
 * that puts one there. Everything else the refusal says is TOASTED here, the
 * moment it arrives (FR-016b, amended 2026-09-24): no form renders a refusal
 * block of its own any more, because every one of them was a layout shift.
 * Between the two, nothing a refusal carries goes unseen.
 *
 * ONE TOAST PER FORM, through `useToastSlot`: a second refusal replaces the
 * first rather than stacking under it — a refusal never accumulates onto the
 * last one — and `clear` takes it down, the way the in-form alert it replaced
 * vanished on a new submission. Each refusal gets a FRESH id; see that hook for
 * why reusing one lost the toast.
 *
 * `title`, where given, names what failed ("Sale not recorded") and the
 * refusal's sentences become its description. Without one the first sentence
 * is the title.
 *
 * `rendered` is read on every render rather than captured once, which is what a
 * multi-step form needs: the create-user wizard passes the CURRENT step's names,
 * so a refusal for an earlier step is toasted when it arrives and placed when
 * the wizard moves back to it.
 *
 * Not an action-calling hook. Forms take their submission from the form library
 * (FR-015b), and this only reads what came back.
 */
export function useFormErrors(options: {
  rendered: readonly string[];
  place?: (name: string, sentence: string) => void;
  title?: string;
}): {
  /** Replaces any previous refusal, places its field errors and toasts the rest. */
  apply: (result: Refusal) => void;
  /** Forgets the refusal and dismisses its toast: on a new submission, or when a dialog reopens. */
  clear: () => void;
  placed: Partial<Record<string, string>>;
} {
  const slot = useToastSlot();
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const { placed } = splitFormErrors(refusal, options.rendered);

  return {
    apply(result) {
      if (result.status !== "error") {
        setRefusal(null);
        slot.dismiss();
        return;
      }
      setRefusal(result);
      const split = splitFormErrors(result, options.rendered);
      for (const [name, sentence] of Object.entries(split.placed)) {
        if (sentence) options.place?.(name, sentence);
      }
      if (split.unplaced.length > 0) {
        toastRefusal(split.unplaced, { id: slot.next(), title: options.title });
      } else {
        // Everything landed on an input this time. The last refusal's toast
        // describes a submission that is no longer the current one.
        slot.dismiss();
      }
    },
    clear() {
      setRefusal(null);
      slot.dismiss();
    },
    placed,
  };
}
