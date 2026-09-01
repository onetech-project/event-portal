"use client";

import { useCallback, useState } from "react";

/**
 * Holds whether the guest has agreed to the Terms & Conditions, and resets on
 * close.
 *
 * Split out so both surfaces — the booking dialog and free registration — reset
 * identically. The reset matters: agreement is deliberately not remembered
 * across openings, so a guest is never carried onward on an acceptance they
 * abandoned.
 *
 * Two ways in, and they are not equal. `setAgreed` is the guest's own — they may
 * tick or untick at any moment, having read nothing (FR-045). `onReachedEnd` is
 * the automatic tick, fired by `TermsViewer` when the reader reaches the bottom.
 *
 * The automatic one can only ever fire ONCE per opening. That latch is FR-045a
 * and it is load-bearing: it is the whole reason scrolling cannot re-tick a box
 * the guest deliberately cleared. Nothing here may "re-sync" this state with the
 * scroll position — an automatic action must not overwrite a deliberate one,
 * least of all one about consent.
 */
type Agreement = {
  agreed: boolean;
  /**
   * Whether the guest has touched the checkbox themselves during this opening.
   * Once they have, the automatic tick is spent for good.
   *
   * Held in the SAME state as `agreed` rather than in a ref, because the two
   * reset together and a ref cannot be written during the render that resets
   * them. One value, one update, no window in which they disagree.
   */
  touched: boolean;
};

const FRESH: Agreement = { agreed: false, touched: false };

export function useTermsAgreement(open: boolean) {
  const [{ agreed }, setAgreement] = useState<Agreement>(FRESH);

  // Reset DURING RENDER, not in an effect. This is React's documented
  // "adjusting state when a prop changes" pattern: an effect would reset one
  // render too late, briefly showing a reopened dialog as already-agreed, and it
  // would cascade an extra render to do it.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) setAgreement(FRESH);
  }

  const setAgreed = useCallback((next: boolean) => {
    setAgreement({ agreed: next, touched: true });
  }, []);

  // The automatic tick, and the second half of FR-045a.
  //
  // `TermsViewer` already latches this to fire once per opening, so in practice
  // it arrives at most once. The `touched` guard here is deliberately redundant:
  // it makes the rule a property of the STATE rather than of one caller's latch
  // discipline, so a future refactor of the viewer — an added ResizeObserver
  // pass, a re-sync on scroll, an observer that fires twice — cannot re-tick a
  // box the guest deliberately cleared. An automatic action must never overwrite
  // a deliberate one, least of all one about consent.
  //
  // Read through the updater rather than from a captured value, so the guard
  // sees the guest's latest action and the callback keeps an empty dep list.
  const onReachedEnd = useCallback(() => {
    setAgreement((prev) =>
      prev.touched ? prev : { agreed: true, touched: false },
    );
  }, []);

  return { agreed, setAgreed, onReachedEnd };
}
