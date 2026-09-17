"use client";

import { useCallback, useRef, useState } from "react";

import { type ActionResult } from "@/lib/action-state";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { splitFormErrors } from "@/lib/form-errors";

/**
 * The browser's side of calling a server action (frontend-architecture-refactor FR-018, FR-019).
 *
 * Forms get this from React Hook Form, which owns their submitting state
 * (FR-015). This is for the writes that are NOT forms — a button that resends an
 * email, a dialog that books an order — where there is still exactly one thing
 * to get right and three places that would otherwise each get it right
 * separately: an in-flight call must block a second one, its failure must be
 * readable, and a reopened dialog must start clean.
 *
 * `run` returns the action's own result, so the caller still branches on what
 * came back rather than on a flag this hook invented.
 */
export function useAction<
  TArgs extends unknown[],
  TResult extends ActionResult,
>(action: (...args: TArgs) => Promise<TResult>) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TResult | null>(null);

  /**
   * Guards the double-submit (FR-018) synchronously.
   *
   * `pending` cannot do it alone: two clicks in the same tick both read the old
   * value, both pass, and both fire — which on the booking path means two orders
   * holding two sets of seats.
   */
  const inFlight = useRef(false);

  const run = useCallback(
    async (...args: TArgs): Promise<TResult | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);

      try {
        const outcome = await action(...args);
        setResult(outcome);
        // The keys the action named, applied (FR-005b-i). Here rather than at
        // each call site so a key added to an action later reaches every screen
        // that calls it, without anyone remembering.
        applyInvalidations(outcome);
        return outcome;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [action],
  );

  const reset = useCallback(() => {
    setResult(null);
    inFlight.current = false;
    setPending(false);
  }, []);

  return {
    run,
    reset,
    isPending: pending,
    isError: result?.status === "error",
    /**
     * Everything the failure says, as one line — its message AND any field
     * errors, since nothing a non-form write renders can place them
     * (FR-016b). Reading `message` alone dropped a field map's sentences.
     */
    error: splitFormErrors(result, []).unplaced.join(" ") || null,
    result,
  };
}
