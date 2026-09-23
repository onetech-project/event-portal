"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

import { EventCombobox } from "@/components/shared/event-combobox";

/**
 * Which event's leaderboard a Super Admin is looking at.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO "ALL EVENTS" ROW, AND THAT IS THE REQUIREMENT RATHER THAN AN OMISSION.
 *
 * A leaderboard ranks visitors inside ONE event's window, from ONE event's
 * ledger; a ranking across events would add points that were never comparable.
 * So `EventCombobox` is given no `clearLabel`, which is how it offers no row
 * that clears the choice — and `EventFilter`, which always offers one, is not
 * used here.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE CHOICE IS A PATH, NOT A QUERY PARAMETER. The event is the `[id]` segment,
 * because that is what `useStaffEventSurface` reads — the table's reset, both
 * dialogs and the stream all take their event from it. `?event_id=` would leave
 * every one of them without an event on a screen that is always about one.
 *
 * `page` and `query` are DROPPED on a switch. Page 4 of one event's ranking is
 * rarely page 4 of another's, and a search for one event's visitor is a search
 * for somebody who is probably not at the next.
 *
 * It lists EVERY event, drafts and finished ones included: an operator setting
 * a draft's duration up before it opens, or settling a dispute after one
 * closed, needs that board as much as a live one. Only the DEFAULT is limited
 * to published events, and that is the index page's decision, not this one's.
 */
export function LeaderboardEventPicker({
  eventId,
  eventName,
}: Readonly<{
  /** The event on screen, or undefined on the index before one is chosen. */
  eventId?: string;
  /**
   * The event's name, resolved by the page. The picker is lazy and cannot name
   * a value it has not loaded; without this it reads "Selected event" until
   * opened.
   */
  eventName?: string;
}>) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  return (
    <EventCombobox
      value={eventId ?? ""}
      onChange={(next) => {
        // Choosing the event already on screen is not a navigation. Pushing it
        // anyway would add a history entry Back then has to step through.
        if (next === "" || next === eventId) return;
        startTransition(() => {
          router.push(`/super-admin/leaderboard/${encodeURIComponent(next)}`);
        });
      }}
      selectedLabel={eventName}
    />
  );
}
