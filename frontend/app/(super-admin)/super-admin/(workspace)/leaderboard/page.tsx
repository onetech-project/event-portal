import { redirect } from "next/navigation";
import { connection } from "next/server";

import { LeaderboardEventPicker } from "@/components/super-admin/leaderboard/leaderboard-event-picker";
import { Card, CardContent } from "@/components/ui/card";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { EventAdminView, EventOption } from "@/types/event/event";

/**
 * The Super Admin's leaderboard, before an event is chosen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS PAGE NEVER SHOWS A BOARD. IT DECIDES WHICH ONE TO SEND YOU TO.
 *
 * A leaderboard is always ONE event's — the ranking is computed inside one
 * event's window from one event's ledger — so the board lives at
 * `/super-admin/leaderboard/[id]`, and this address answers "which event?":
 *
 *   1. The PUBLISHED event that starts LAST. Published only, because that is
 *      the event a visitor can be scoring at right now; a draft has nobody on
 *      it and a finished one is history. The events list already orders by
 *      start date, newest first, so its first published row IS the answer, and
 *      no query exists here to disagree with it.
 *   2. No events at all → say so. No picker, no podium, no controls: there is
 *      nothing to pick and nothing to set a duration on.
 *   3. Events, but none published → the picker, with NOTHING chosen. Falling
 *      back to a draft would open a board that looks broken because nobody
 *      can be on it yet; the operator picks one deliberately instead.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The picker itself lists EVERY event, drafts and finished ones included —
 * only the default is limited to published events.
 *
 * Both reads THROW rather than degrade. A failed read that fell through to
 * "No events yet" would tell an operator their events are gone.
 */
export default async function SuperAdminLeaderboardIndexPage() {
  // THE REQUEST-TIME DEPENDENCY, STATED — `user-management/page.tsx` has the
  // full reasoning. `readSessionToken` swallows the "outside a request" error,
  // so nothing else marks this route dynamic: it takes no params, Next
  // prerenders it, the API answers 401, and the BUILD dies. It did, on the
  // first build of this page.
  await connection();

  const newest = await newestPublished();
  // OUTSIDE any try: `redirect()` throws the framework's control-flow signal,
  // and a catch around it would swallow the navigation.
  if (newest !== null) {
    redirect(`/super-admin/leaderboard/${encodeURIComponent(newest)}`);
  }

  const anyEvent = await hasAnyEvent();

  return (
    <div className="w-full space-y-6 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.5px] text-foreground">
            Leaderboard
          </h1>
          <p className="pt-1 text-sm text-muted-foreground">
            Visitors ranked by the points they earned inside the duration.
          </p>
        </div>

        {anyEvent ? <LeaderboardEventPicker /> : null}
      </div>

      <Card>
        <CardContent className="py-10 text-center">
          {anyEvent ? (
            <>
              {/*
                Not the bare "Choose an event": that is the picker's own
                placeholder, and the prompt must not read as a second control.
              */}
              <p className="font-medium">
                Choose an event to see its leaderboard
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                No event is published yet, so none is opened for you.
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">No events yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                A leaderboard belongs to an event. Create one and its
                leaderboard will appear here.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The id of the published event that starts last, or null when none is. */
async function newestPublished(): Promise<string | null> {
  const page = await adminFetch<Page<EventAdminView>>(
    "/super-admin/events?status=PUBLISHED&page=1&limit=1",
  );
  return page.items[0]?.id ?? null;
}

/**
 * Whether any event exists, in any status.
 *
 * The OPTIONS read rather than the list: it is the picker's own source, so
 * "the picker would offer something" and "an event exists" cannot disagree.
 */
async function hasAnyEvent(): Promise<boolean> {
  const options = await adminFetch<EventOption[]>(
    "/super-admin/events/options?page=1&limit=1",
  );
  return options.length > 0;
}
