import { ExternalLink } from "lucide-react";
import { type ReactNode } from "react";

import { EventTimeDialog } from "@/components/admin/leaderboard/event-time-dialog";
import { LiveLeaderboard } from "@/components/admin/leaderboard/live-leaderboard";
import { LeaderboardTable } from "@/components/admin/leaderboard/leaderboard-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { EventAdminView } from "@/types/event/event";
import { cn } from "@/lib/utils";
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
 *
 * ## One screen, two consoles
 *
 * The event Admin's page and the Super Admin's per-event page both render this.
 * Nothing here says which is which — the client islands below read that from
 * the address — so the Super Admin's differences arrive as props the Admin's
 * page simply does not pass: a picker, the event's id and its status. Left out,
 * each renders exactly what the Admin's screen always has.
 */
export function LeaderboardView({
  leaderboard,
  query,
  eventStart,
  eventEnd,
  eventSlug,
  eventStatus,
  eventId,
  picker,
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
  /**
   * The event's STORED status, when the page read it.
   *
   * The public board serves PUBLISHED events only, so for a draft or a finished
   * one "Open Leaderboard" would open a 404 in a new tab — and a Super Admin
   * reaches those boards routinely, since the picker lists every event.
   * Undefined leaves the link to `eventSlug` alone, which is the Admin page's
   * arrangement and is unchanged.
   */
  eventStatus?: EventAdminView["status"];
  /**
   * The event on screen, when the address names one — the Super Admin's
   * `[id]`. It KEYS the client islands, so switching events starts them over:
   * a pushed podium, a stale cue, a half-typed duration or an open dialog from
   * the last event must not survive onto the next one's board.
   */
  eventId?: string;
  /** The event picker, beside the header's controls. Only the Super Admin's
   * board has one; an Admin's board is one event by definition. */
  picker?: ReactNode;
}>) {
  const searching = query.trim() !== "";
  const nothingAtAll = leaderboard.podium.length === 0 && !searching;
  const publicBoard =
    eventSlug !== undefined &&
    eventSlug !== "" &&
    (eventStatus === undefined || eventStatus === "PUBLISHED");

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

        {/*
          WRAPS ONLY WHEN IT CARRIES THE PICKER. Three controls beside the title
          do not fit a phone's width; the Admin's two always have, so their row
          is left exactly as it was.
        */}
        <div
          className={cn(
            "flex items-center gap-2",
            picker !== undefined && "flex-wrap justify-end",
          )}
        >
          {picker}

          {publicBoard ? (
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
            key={eventId}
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
        key={eventId}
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
              key={eventId}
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
