"use client";

import { useState } from "react";

import { type Refusal, splitFormErrors } from "@/lib/form-errors";

/**
 * A form's refusal, held and split (frontend-architecture-refactor FR-016b,
 * FR-016c; contracts/refusals.md §3a).
 *
 * The form passes the names it renders an error slot for, and — where it keeps
 * its errors somewhere of its own, as React Hook Form does — a `place` callback
 * that puts one there. It renders `unplaced` in a `FormErrorAlert` inside itself.
 * Between the two, nothing a refusal carries goes unseen.
 *
 * `rendered` is read on every render rather than captured once, which is what a
 * multi-step form needs: the create-user wizard passes the CURRENT step's names,
 * so a refusal for an earlier step is unplaced until the wizard moves back to it.
 *
 * Not an action-calling hook. Forms take their submission from the form library
 * (FR-015b), and this only reads what came back.
 */
export function useFormErrors(options: {
  rendered: readonly string[];
  place?: (name: string, sentence: string) => void;
}): {
  /** Replaces any previous refusal — they never accumulate — and places its field errors. */
  apply: (result: Refusal) => void;
  /** Forgets the refusal: on a new submission, or when a dialog reopens. */
  clear: () => void;
  placed: Partial<Record<string, string>>;
  unplaced: readonly string[];
} {
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const { placed, unplaced } = splitFormErrors(refusal, options.rendered);

  return {
    apply(result) {
      if (result.status !== "error") {
        setRefusal(null);
        return;
      }
      setRefusal(result);
      const split = splitFormErrors(result, options.rendered);
      for (const [name, sentence] of Object.entries(split.placed)) {
        if (sentence) options.place?.(name, sentence);
      }
    },
    clear() {
      setRefusal(null);
    },
    placed,
    unplaced,
  };
}
