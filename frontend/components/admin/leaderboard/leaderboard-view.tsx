import { ExternalLink } from "lucide-react";

import { EventTimeDialog } from "@/components/admin/leaderboard/event-time-dialog";
import { LiveLeaderboard } from "@/components/admin/leaderboard/live-leaderboard";
import { LeaderboardTable } from "@/components/admin/leaderboard/leaderboard-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Leaderboard } from "@/types/points/admin";

/**
 * The leaderboard screen (FR-130, FR-131, FR-133; design node 1568-30759).
 *
 * A SERVER component. It owns no state — the duration lives in its dialog and
 * the search writes to the URL — so this file renders on the server and ships
 * no JavaScript of its own.
 *
 * ## The card is the design's, and it holds the controls as well as the table
 *
 * Node 1568:30925 is one bordered panel containing the search row AND the
 * table. Putting the controls outside it, as this used to, left the search box
 * floating over the page ground with nothing tying it to the rows it filters.
 *
 * ## Two empty states, and they are not the same statement
 *
 * "Nobody has scored yet" means the event has produced nothing. A search that
 * matched nothing means something else entirely, and that one belongs INSIDE
 * the table — where the rows would have been — rather than replacing the whole
 * screen, because the podium and the search box must both stay on screen for
 * the operator to correct themselves (FR-133, FR-172).
 */
export function LeaderboardView({
  leaderboard,
  query,
  eventStart,
  eventEnd,
  eventSlug,
}: Readonly<{
  leaderboard: Leaderboard;
  query: string;
  /**
   * The event's own first and last day, `YYYY-MM-DD`, for the duration dialog's
   * calendars. Undefined when the page's event read failed — see the dialog.
   */
  eventStart?: string;
  eventEnd?: string;
  /** The event's slug, for the public leaderboard link. Undefined when the
   * page's event read failed. */
  eventSlug?: string;
}>) {
  const searching = query.trim() !== "";
  const nothingAtAll = leaderboard.podium.length === 0 && !searching;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.5px] text-foreground">
            Leaderboard
          </h1>
          <p className="pt-1 text-sm text-muted-foreground">
            Visitors ranked by the points they earned inside the duration.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {eventSlug ? (
            <Button
              variant="outline"
              render={
                <a
                  href={`/events/${eventSlug}/leaderboard?view=board`}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <ExternalLink aria-hidden className="size-4" />
              Open Leaderboard
            </Button>
          ) : null}

          <EventTimeDialog
            from={leaderboard.from}
            to={leaderboard.to}
            eventStart={eventStart}
            eventEnd={eventEnd}
          />
        </div>
      </div>

      {/*
        ALWAYS MOUNTED, INCLUDING OVER THE EMPTY STATE.

        It used to live inside the `else` below, which meant a leaderboard that
        started empty opened NO stream — so the one moment live updates matter
        most, the minutes after an event opens, was the one moment they did not
        work. The first sale left the screen saying "nobody has scored yet"
        until somebody reloaded.

        It renders nothing while there is no podium, so the empty state below is
        undisturbed; when a frame arrives it draws the podium AND (on an
        unfiltered first page) refreshes, which brings the table with it.

        `live` is false on a searched or deep page: those views raise a cue
        rather than re-sorting rows under the reader (FR-177).
      */}
      <LiveLeaderboard
        podium={leaderboard.podium}
        live={!searching && leaderboard.page === 1}
      />

      {nothingAtAll ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-medium">Nobody has scored yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Points earned inside the duration will appear here. Widen it if
              you expected somebody.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/*
            The search box lives INSIDE the table's header now (FR-183), which
            is where every other admin list puts it. `SearchParamInput` replaces
            the bespoke `LeaderboardSearch`: it debounces, writes to the address
            and resets the page exactly the same way, and additionally wraps the
            write in a transition — so the rows stay on screen instead of
            blanking on every keystroke.
          */}
          <Card className="gap-0 p-5 bg-background">
            <LeaderboardTable
              leaderboard={leaderboard}
              searching={searching}
              query={query}
            />
          </Card>
        </>
      )}
    </div>
  );
}
