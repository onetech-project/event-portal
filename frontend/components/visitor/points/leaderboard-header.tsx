import type { ReactNode } from "react";

import { EventMark } from "@/components/layout/event-mark";

/**
 * The board's top bar: the event's logo on the left, and whatever the visitor's
 * state calls for on the right (design node 1493-53).
 *
 * The RIGHT side is a slot rather than a decision made here. Anonymous, it holds
 * "COME JOIN US!"; recognised, the visitor's chip. Both are client components
 * with their own event handlers, and taking them as children keeps this one
 * free of the directive.
 *
 * ## The mark is shared, and the fallback is the Manjo mark (spec 033 FR-006)
 *
 * An event with no brand logo used to get its NAME as bare text, then (spec
 * 031 FR-007) a ticket glyph beside the name. The rule lives in `EventMark`,
 * shared with every other surface that wears a logo, and since spec 033 the
 * fallback is the platform's Manjo mark ALONE. An unbranded venue screen
 * therefore no longer names its event in this bar — accepted in the 2026-11-11
 * clarification; an organiser who wants it named uploads a logo.
 *
 * `EventMark` renders a plain `<img>` for the same reason this file used to say
 * so itself: the logo is served by the object store under an address
 * `next/image` cannot be made to fetch here. That is no longer a passing remark
 * — it is a recorded decision with four verified reasons behind it (spec 031,
 * research R8), the sharpest being that Next 16's optimizer refuses loopback
 * addresses outright, so every logo would 400 in local development and across
 * the whole acceptance run.
 *
 * ## No client fetch, deliberately
 *
 * This board receives its event as server-rendered props, so the mark is right
 * on the first paint. SC-006 requires that: the guest purchase header resolves
 * its event in the browser and therefore swaps after hydration, and the
 * leaderboard must NOT acquire the same transition just because it shares a
 * component.
 */
export function LeaderboardHeader({
  event,
  right,
}: Readonly<{
  /** `logo_url` is nullable-ish: the API answers `""` for an event with none. */
  event: { name: string; logo_url: string | null };
  right?: ReactNode;
}>) {
  return (
    <header className="flex items-center justify-between gap-4">
      <EventMark
        name={event.name}
        logoUrl={event.logo_url}
        className="h-12 max-w-40 sm:h-15.5"
      />
      {right}
    </header>
  );
}
