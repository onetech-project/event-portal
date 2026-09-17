"use client";

import { useEffect, useState } from "react";

/**
 * "EVENT ENDS IN" — the countdown to the moment earning stops (spec 029 FR-029,
 * research R21, design node 1493-53).
 *
 * The target is the board's `ends_at`: the leaderboard window's end when the
 * event has one, and the event's own end otherwise. That is the instant a till
 * or a booth stops crediting (spec 028 FR-275), which is what makes it the
 * honest thing to count to.
 *
 * NULL UNTIL MOUNTED, for `sales-countdown.tsx`'s reason: a value computed
 * during render is computed twice — server, then hydration — and a second of
 * drift makes React throw the tree away, losing whatever the visitor was in the
 * middle of doing.
 *
 * At zero it shows zeros rather than disappearing: a board with no countdown
 * looks like a board that forgot, and "00" says the event is over.
 */
export function EventEndCountdown({ endsAt }: Readonly<{ endsAt: string }>) {
  const target = new Date(endsAt).getTime();
  const [remaining, setRemaining] = useState<Remaining | null>(null);

  useEffect(() => {
    if (Number.isNaN(target)) return;
    // Immediately, so the first painted frame is already right.
    const tick = () => setRemaining(remainingFrom(target, Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target]);

  if (remaining === null) return null;

  return (
    <section
      aria-label="Event ends in"
      className="flex flex-col items-center gap-3"
    >
      <span className="flex items-center gap-2">
        <span aria-hidden className="h-px w-10 bg-foreground/10" />
        {/* LITERAL capitals, not a CSS transform: `text-transform` changes what
            is painted and not what the DOM says, so an acceptance scenario —
            and a screen reader — would still meet "Event ends in". The copy is
            fixed as capitals (contracts/frontend.md §7). */}
        <span className="text-[11px] font-bold tracking-[1.1px] text-muted-foreground">
          EVENT ENDS IN
        </span>
        <span aria-hidden className="h-px w-10 bg-foreground/10" />
      </span>

      <div className="flex items-start gap-2">
        <Unit value={remaining.days} label="DAYS" />
        <Unit value={remaining.hours} label="HOURS" />
        <Unit value={remaining.minutes} label="MINUTES" />
        <Unit value={remaining.seconds} label="SECONDS" />
      </div>
    </section>
  );
}

function Unit({ value, label }: Readonly<{ value: number; label: string }>) {
  return (
    <span className="flex min-w-12.5 flex-col items-center rounded-lg border bg-black/30 px-3 py-2">
      <span className="text-lg leading-[21.6px] font-bold text-foreground tabular-nums">
        {value}
      </span>
      <span className="text-[9px] tracking-[0.45px] text-muted-foreground">
        {label}
      </span>
    </span>
  );
}

type Remaining = {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
};

/** The gap, floored at zero: an ended event counts to 0, never past it. */
function remainingFrom(target: number, now: number): Remaining {
  const ms = Math.max(0, target - now);
  const seconds = Math.floor(ms / 1000);
  return {
    days: Math.floor(seconds / 86_400),
    hours: Math.floor((seconds % 86_400) / 3_600),
    minutes: Math.floor((seconds % 3_600) / 60),
    seconds: seconds % 60,
  };
}
