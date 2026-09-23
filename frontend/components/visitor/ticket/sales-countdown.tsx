"use client";
import { Separator } from "@/components/visitor/ticket/countdown-separator";
import { Unit } from "@/components/visitor/ticket/countdown-unit";

import { useEffect, useState } from "react";

/**
 * A live countdown to the event's start date.
 *
 * It counts down to when the event begins, not to when any individual ticket
 * stops selling: the deadline the guest actually cares about is the doors
 * opening, and it stays fixed while ticket windows come and go beneath it.
 *
 * Once the event has started it stays, frozen at 00 on every unit under the
 * same "Event starts in" label, and never counts into the negative (spec 007
 * FR-003, clarified 2026-09-23). It used to vanish at the start instead; but it
 * is part of the framing on every screen of the journey, and a frame that loses
 * a piece the moment the doors open reads as one that broke. Zeros say the wait
 * is over.
 *
 * Only a missing or unparseable start date renders nothing: there is no moment
 * to count to, so there is nothing honest to show.
 */
export function SalesCountdown({ startDate }: { startDate: string | null }) {
  const target = startDate ? new Date(startDate).getTime() : NaN;

  /**
   * Null until mounted, and NOT seeded from `Date.now()` during render.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * This renders inside a server-rendered page, so a value computed during
   * render is computed twice — once on the server, once at hydration — with the
   * response time in between. One second of drift is enough for React to
   * declare a mismatch and throw the whole tree away.
   *
   * That regeneration discards in-flight interaction, which is how the bug
   * actually surfaced: the acceptance suite's ticket-gate scenario lost a click
   * on the quantity stepper and failed with the control "not found", three
   * components away from the countdown that caused it.
   *
   * A countdown the server computed is stale before it arrives, so rendering
   * nothing until the browser can compute it is not a compromise — it is the
   * same judgement FR-025 makes about loading shells. Better absent than wrong.
   *
   * That includes the zeros. They look stable enough to render on the server,
   * but "the start has passed" is itself a reading of the clock, and a browser a
   * second behind the server disagrees about it (spec 007 FR-008).
   * ───────────────────────────────────────────────────────────────────────────
   */
  const [remaining, setRemaining] = useState<Remaining | null>(null);

  useEffect(() => {
    if (Number.isNaN(target)) return;

    // Immediately, so the first painted frame after mount is already correct
    // rather than a second behind.
    const tick = () => setRemaining(remainingFrom(target, Date.now()));
    tick();

    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target]);

  if (!remaining) return null;

  return (
    <section
      aria-label="Time remaining until the event starts"
      className="border-b bg-background py-3"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-4 px-6">
        {/* Names the duration, not a date: the payment screen shows this beside
            the payment-expiry timer, and a guest must never mistake one for the
            other (spec FR-017). */}
        <p className="text-sm text-muted-foreground">Event starts in</p>

        <div className="flex items-start gap-4">
          <Unit value={remaining.days} label="Days" />
          <Separator />
          <Unit value={remaining.hours} label="Hours" />
          <Separator />
          <Unit value={remaining.minutes} label="Min" />
          <Separator />
          <Unit value={remaining.seconds} label="Sec" />
        </div>
      </div>
    </section>
  );
}

type Remaining = {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

/**
 * The gap, floored at zero: a start that has passed counts to 0 and never past
 * it, however long ago it was. An unparseable target never reaches here — the
 * effect bails out on NaN before it ticks.
 */
function remainingFrom(target: number, now: number): Remaining {
  const ms = Math.max(0, target - now);
  const seconds = Math.floor(ms / 1000);
  return {
    days: Math.floor(seconds / 86400),
    hours: Math.floor((seconds % 86400) / 3600),
    minutes: Math.floor((seconds % 3600) / 60),
    seconds: seconds % 60,
  };
}
