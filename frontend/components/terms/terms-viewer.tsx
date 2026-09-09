"use client";

import { useCallback, useEffect, useRef } from "react";

import { API_CODES, ApiError } from "@/lib/api-client";
import { useEventTerms } from "@/hooks/event/useEventTerms";

/**
 * The event's Terms & Conditions, plus the end-of-document signal (spec 022).
 *
 * ONE component serves both surfaces — the booking dialog and the free
 * registration form — so the two cannot drift apart in wording, in behaviour, or
 * in what agreeing is taken to mean (FR-043).
 *
 * This component deliberately owns NOTHING about consent. It renders the
 * document and reports, exactly once per opening, that the reader reached the
 * end. What that fact authorises is the caller's business — and that separation
 * is why this file needed no change when the read-through GATE was withdrawn on
 * 2026-08-21. What moved was the meaning of the signal, from "unlock the Agree
 * button" to "tick the checkbox for them"; the signal itself did not move.
 */
/**
 * Slack allowed on the measurements, in pixels.
 *
 * ONE number governs BOTH boundaries, and FR-014d requires it to stay that way:
 * whether the document overflows its reading area at all, and whether the reader
 * has reached the bottom of it. Two independently-chosen thresholds are exactly
 * how a document that overflows by three pixels ends up satisfying the bottom
 * test while resting at the top — the reported defect, one size up.
 *
 * Non-zero on purpose (FR-047). Fractional device pixel ratios, browser zoom and
 * sub-pixel layout routinely leave scrollTop + clientHeight a fraction short of
 * scrollHeight, so exact equality would refuse a guest who has visibly reached
 * the bottom — permanently, since there is nothing further to scroll.
 */
const TOLERANCE = 4;

export function TermsViewer({
  eventSlug,
  eventName,
  enabled = true,
  onReachedEnd,
}: {
  /** What `useEventTerms` fetches by — the event's public identifier. */
  eventSlug: string;
  eventName: string;
  /** Gates the query, the same way `useEventTerms(slug, open)` already does. */
  enabled?: boolean;
  /** Fires ONCE, when the read-through condition is first satisfied. */
  onReachedEnd: () => void;
}) {
  const terms = useEventTerms(eventSlug, enabled);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // Latched in a ref, not state: this must fire exactly once, and a ref cannot
  // be lost to a render between the observer firing and the state committing.
  const firedRef = useRef(false);

  const fire = useCallback(() => {
    if (firedRef.current) return;
    const el = scrollRef.current;

    // FR-014d, REVERSED 2026-08-26: a document that does not overflow its reading
    // area is manual-only. The guest has been SHOWN the whole text, which is not
    // the same as having agreed to it. This previously did the opposite — a short
    // document counted as "read by being shown" and ticked the box on open, which
    // is the defect this guard removes.
    //
    // The guard lives HERE rather than in evaluate(), and that placement is
    // load-bearing. fire() is the one choke point all four trigger paths share:
    // the mount-time evaluate(), the onScroll handler, the IntersectionObserver
    // callback and the ResizeObserver callback. The observer is the PRIMARY
    // mechanism and calls fire() directly — and on a short document the trailing
    // sentinel sits permanently inside the root's viewport, so it reports
    // isIntersecting immediately. Guarding only evaluate() therefore leaves the
    // box ticking itself exactly as before: a change that reads correctly and
    // does nothing at all.
    //
    // Re-measured on every attempt and never latched, which is FR-047a in both
    // directions at no extra cost: a reading area that shrinks into overflow arms
    // the tick, and one that grows until the document fits disarms it back to
    // manual-only.
    if (!el || el.scrollHeight <= el.clientHeight + TOLERANCE) return;

    // Set AFTER the guard, never before. A refused attempt must not spend the
    // once-per-opening latch, or a document that only later becomes scrollable
    // could never tick at all.
    firedRef.current = true;
    onReachedEnd();
  }, [onReachedEnd]);

  // Re-arm the latch when the surface closes.
  //
  // Without this the automatic tick never fires again on a SECOND opening
  // whenever the host keeps this component mounted: useTermsAgreement resets
  // `agreed` to false, but `firedRef` would still be true, so nothing would ever
  // call onReachedEnd again. A ref mutation, not setState, so no cascading render.
  useEffect(() => {
    if (!enabled) firedRef.current = false;
  }, [enabled]);

  /**
   * Has the reader reached the bottom?
   *
   * The overflow precondition is deliberately NOT checked here. fire() owns it,
   * for every trigger path at once — see the comment there. This function asks
   * one question only, and a document that has no bottom to reach is refused
   * downstream rather than short-circuited here.
   */
  const evaluate = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - TOLERANCE) {
      fire();
    }
  }, [fire]);

  // The PRIMARY mechanism is the sentinel, not the scroll handler.
  //
  // FR-046 requires the gate to open for every way a person reads: pointer
  // scrolling, PageDown and End, and assistive technology. An IntersectionObserver
  // on a trailing sentinel satisfies all of those, because it reports that the end
  // of the document became visible however that happened. A scroll listener alone
  // would make this a pointer-only affordance — a screen-reader user who read the
  // whole document might never generate a scroll event, and could never consent.
  //
  // The scroll and resize handlers below are a secondary trigger for the cases the
  // observer does not cover, not the other way round.
  useEffect(() => {
    if (!terms.isSuccess) return;
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;

    // Content just rendered: measure once, so a document that is already at its
    // bottom does not wait for a scroll event that will never come. A document
    // that does not overflow at all is refused by fire() itself.
    evaluate();

    if (typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        // `evaluate()`, NOT `fire()` directly — fixed 2026-09-02 after a real
        // failure, and the distinction is a consent guarantee rather than a
        // refinement.
        //
        // The observer answers "the sentinel became visible", which is NOT the
        // same as "the reader reached the bottom". The sentinel is a 1px box
        // sitting inside this container's bottom padding, and at `threshold: 0`
        // it intersects the root whenever the overflow is small — measured in a
        // failing acceptance run: scrollTop 0, clientHeight 475, scrollHeight
        // 481. Six pixels clears TOLERANCE, so fire()'s overflow guard admitted
        // it, and a guest who had not scrolled a single pixel had the box ticked
        // for them.
        //
        // That is the same defect the TOLERANCE comment above already describes,
        // one size up again. fire() asks "does this overflow"; only evaluate()
        // asks "is the reader at the bottom", and BOTH questions have to be
        // answered before anything is agreed to on someone's behalf.
        //
        // This costs FR-046 nothing. The observer is still the primary trigger
        // and still catches the reader who never scrolls — reaching the end IS
        // the position check being satisfied, however they got there. What it no
        // longer does is treat "visible" as "read".
        if (entries.some((e) => e.isIntersecting)) evaluate();
      },
      { root, threshold: 0 },
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [terms.isSuccess, evaluate, fire]);

  // Re-evaluate when the reading area changes size (FR-047): a window enlarged
  // after the end was reached must not un-satisfy the gate, and one shrunk must
  // be re-measured rather than left stale.
  useEffect(() => {
    if (!terms.isSuccess) return;
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => evaluate());
    ro.observe(el);
    return () => ro.disconnect();
  }, [terms.isSuccess, evaluate]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="pb-3">
        <p className="text-base leading-6 text-terms-heading">
          Terms &amp; Conditions for:
        </p>
        <p className="text-base leading-6 font-bold text-terms-heading">
          {eventName}
        </p>
      </div>

      <hr className="border-t" />

      {/*
        tabIndex={0} is load-bearing, not decoration. A plain overflow-y-auto div
        cannot receive focus, so PageDown and End never reach it and a
        keyboard-only guest can never satisfy the gate — FR-046 would fail
        outright while the feature looked finished to a mouse user.
      */}
      <div
        ref={scrollRef}
        onScroll={evaluate}
        tabIndex={0}
        role="region"
        aria-label={`Terms and Conditions for ${eventName}`}
        className="min-h-0 flex-1 overflow-y-auto py-3.5 text-sm leading-5 text-terms-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {terms.isPending ? (
          <p className="text-muted-foreground">Loading terms…</p>
        ) : terms.isError ? (
          <p className="text-muted-foreground">
            {terms.error instanceof ApiError &&
            terms.error.code === API_CODES.termsNotAuthored
              ? "This event's Terms & Conditions are not available yet. Please try again later."
              : "We could not load the Terms & Conditions. Please close this dialog and try again."}
          </p>
        ) : (
          <>
            {/* Sanitized server-side on write (bluemonday); rendered verbatim. */}
            <div
              className="terms-content [&_ol]:list-decimal [&_ol]:space-y-3.5 [&_ol]:pl-10 [&_ul]:list-disc [&_ul]:pl-6 [&_p]:pb-3.5"
              dangerouslySetInnerHTML={{ __html: terms.data.content }}
            />
            {/* The trailing sentinel the observer watches. aria-hidden: it is a
                measurement device, not content. */}
            <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
          </>
        )}
      </div>

      <hr className="border-t" />
    </div>
  );
}
