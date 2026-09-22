"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Trophy } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { useVisitorLeaderboard } from "@/hooks/points/useVisitorLeaderboard";
import { deriveStanding } from "@/lib/points/standing";
import { queryKeys } from "@/lib/query-key";
import type { PublicBoard, VisitorStanding } from "@/types/points/visitor";

import { ChangeUsernameDialog } from "./change-username-dialog";
import { EarnPointsOnboarding } from "./earn-points-onboarding";
import { EventEndCountdown } from "./event-end-countdown";
import { IdentifyDialog } from "./identify-dialog";
import { LeaderboardHeader } from "./leaderboard-header";
import { LeaderboardIntro } from "./leaderboard-intro";
import { MissionBanner } from "./mission-banner";
import { PublicPodium } from "./public-podium";
import { PublicStandingsList } from "./public-standings-list";
import { StandingCard } from "./standing-card";
import { SignOutButton } from "@/components/shared/sign-out-button";
import { forgetVisitor } from "@/services/points/visitor/forget-visitor";

import { VisitorChip } from "./visitor-chip";

/**
 * How long the intro holds before the onboarding replaces it. FR-003 allows at
 * most 3 seconds; the test pins it below that.
 */
export const INTRO_HOLD_MS = 2400;

/** Where in the arrival sequence the visitor is. */
type Stage = "intro" | "onboarding" | "board";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * The visitor leaderboard, from arrival to the live board (spec 029 FR-002 to
 * FR-011, FR-022 to FR-030).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SEQUENCE IS STATE, NOT ROUTES.
 *
 * Intro, onboarding and board are one address. Three routes would make the
 * browser's back button replay the intro, and would make "returning from the
 * mission page skips it" (FR-003) a question about referrers. Instead the
 * mission page returns with `?view=board`, which starts here on the board —
 * and the parameter is stripped at once, so a reload of that address is a
 * fresh arrival again rather than a bookmark that skips the intro forever.
 *
 * A device that already has a visitor skips the ONBOARDING stage outright and
 * goes intro → board (FR-003, changed 2026-09-21); see the hold's effect.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE STANDING IS DERIVED FROM THE STREAM, AND RE-READ ONLY WHEN IT MUST BE.
 *
 * Most of what moves a visitor's place is other people: #9 overtakes and the
 * chip must say "Rank 10" though nothing about the visitor changed. Every frame
 * carries the whole Top 20, so rank, "YOU" and both gaps are recomputed from it
 * (`deriveStanding`). `/me` is re-read only when a frame reports the visitor's
 * OWN entry changed — their total or their name — because that is the one thing
 * twenty other rows cannot tell them.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function LeaderboardExperience({
  initial,
  slug,
  initialStanding = null,
  startOnBoard = false,
  openIdentify = false,
}: Readonly<{
  initial: PublicBoard;
  slug: string;
  /** The server's first read of `/me`, or null for a visitor this device has not identified. */
  initialStanding?: VisitorStanding | null;
  /** True when the address carried `?view=board` (FR-003). */
  startOnBoard?: boolean;
  /** True when the address carried `?identify=1` — the mission page sends it. */
  openIdentify?: boolean;
}>) {
  const queryClient = useQueryClient();
  const eventId = initial.event.id;

  const [stage, setStage] = useState<Stage>(startOnBoard ? "board" : "intro");
  const [identifying, setIdentifying] = useState(openIdentify);
  const [renaming, setRenaming] = useState(false);
  /*
    Whether this device has a visitor to read a standing for.

    Seeded from the SERVER's read, because the cookie is HttpOnly and nothing
    here can see it. It then moves in the browser when the dialog succeeds —
    rather than by refreshing the route, which would remount this component and
    replay the arrival at the visitor who just identified themselves.
  */
  const [recognised, setRecognised] = useState(initialStanding !== null);
  const [forgetting, startForgetting] = useTransition();

  /*
    Forgetting is a CLIENT-STATE change, like identifying (FR-042's note): the
    cookie goes on the server, and the board becomes anonymous here. A
    `router.refresh()` would re-enter the route and replay the arrival at
    somebody who has just pressed a button, and a reload would do it twice.

    The standing is dropped from the query cache as well. Leaving it there would
    let the next identification paint the PREVIOUS visitor's points for a frame
    before its own read landed — on a phone somebody has just handed over.
  */
  const unrecognise = () => {
    queryClient.removeQueries({
      queryKey: queryKeys.visitorStanding(eventId),
    });
    setRecognised(false);
  };
  const forget = () =>
    startForgetting(async () => {
      await forgetVisitor(eventId);
      unrecognise();
    });

  /*
    A RENAME THAT FOUND NO VISITOR (spec 026 FR-019b). The cookie lapsed or was
    refused between identifying and pressing Save, so the board stops calling
    this device anybody — for `forget`'s reasons, cache included — and asks who
    they are, here.

    NOT `router.replace(…?identify=1)`, which is how the mission page asks. That
    arrives from ANOTHER route, so this component mounts and seeds `identifying`
    from `openIdentify`. On this route nothing remounts, the seed has already
    been taken, and the address would change with no dialog opening.
  */
  const identifyAgain = () => {
    setRenaming(false);
    unrecognise();
    setIdentifying(true);
  };
  // `identified` re-opens the stream once this device has a visitor: the token
  // is read from the cookie when the connection is MADE, so a stream opened
  // before identification stays anonymous and never reports the viewer's own
  // changes.
  const { entries, ownChanges } = useVisitorLeaderboard({
    eventId,
    initial,
    identified: recognised,
  });

  const { data: identifiedStanding } = useQuery({
    queryKey: queryKeys.visitorStanding(eventId),
    queryFn: async (): Promise<VisitorStanding> => {
      const response = await fetch(
        `/api/leaderboard/${encodeURIComponent(eventId)}/me`,
      );
      if (!response.ok) throw new Error("standing unavailable");
      return (await response.json()) as VisitorStanding;
    },
    // Nothing to ask for until this device has identified itself.
    enabled: recognised,
    initialData: initialStanding ?? undefined,
    /*
      NEVER STALE ON ITS OWN, AND THAT IS THE WHOLE DESIGN.

      The stream is this query's freshness mechanism: a frame says when the
      visitor's own entry moved, and the effect below invalidates — which
      refetches whatever the staleness rules say. Leaving the default 30 s in
      place would instead re-read `/me` on mount and on every window focus,
      throwing away the standing the SERVER just rendered the page with and
      replacing it with an identical one, per visitor, per phone, at a venue.
    */
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  /*
    THE STANDING FOLLOWS `recognised`, NOT THE CACHE (FR-081).

    `initialData` re-seeds this query the moment its entry is missing, so
    emptying the cache when a device is forgotten put the previous visitor's
    standing straight back and the board stayed theirs. Reading it through the
    flag makes "forgotten" a single source of truth — the same flag the stream
    and the chip already follow.
  */
  const standing = recognised ? identifiedStanding : undefined;

  /*
    THE SERVER'S READ WINS ON ARRIVAL.

    The cache outlives a navigation, and `initialData` is ignored once a query
    has data — so a visitor who claimed the mission and was sent back here saw
    the total this page held BEFORE they earned, while the board beside it
    showed the new one. Measured 2026-09-16: the card read "0 POINTS" under a
    row reading "YOU 100".

    `initialStanding` is a fresh server read made for THIS render, so it is
    never older than what is cached; writing it in replaces the stale copy
    without a request. The stream keeps it current from then on.
  */
  useEffect(() => {
    if (initialStanding === null) return;
    queryClient.setQueryData(
      queryKeys.visitorStanding(eventId),
      initialStanding,
    );
  }, [queryClient, eventId, initialStanding]);

  // The one thing the board's entries cannot carry: the visitor's own total
  // when they are outside the twenty (FR-007). A counter rather than a flag, so
  // two changes in a row are two refreshes.
  useEffect(() => {
    if (ownChanges === 0) return;
    queryClient.invalidateQueries({
      queryKey: queryKeys.visitorStanding(eventId),
    });
  }, [ownChanges, queryClient, eventId]);

  /*
    The intro's hold. A device asking for reduced motion gets the change at
    once instead of a held, faded card (FR-003). Scheduled rather than set
    synchronously: a setState in an effect body cascades a render.

    WHERE IT HANDS OVER TO DEPENDS ON WHETHER THIS DEVICE HAS A VISITOR
    (FR-003, changed 2026-09-21). "How to Earn Points" is the one stage that
    teaches something, and a recognised visitor has been past it — at the
    venue, on every reload, between every mission. They get the branding and
    then their standing.

    `recognised` is seeded from the SERVER's read of `/me`, so the choice is
    made on the first render: no onboarding is painted and then withdrawn. It
    is in the dependencies because the rule reads it, and nothing can flip it
    while the intro holds — the only controls that do live on the board, and
    `?identify=1` never arrives without `?view=board`.
  */
  useEffect(() => {
    if (stage !== "intro") return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia(REDUCED_MOTION).matches;
    const timer = setTimeout(
      () => setStage(recognised ? "board" : "onboarding"),
      reduced ? 0 : INTRO_HOLD_MS,
    );
    return () => clearTimeout(timer);
  }, [stage, recognised]);

  /*
    Both parameters have done their job the moment they are applied, so they
    leave the address — a bookmark of `?view=board` must not skip the arrival
    forever.

    ─────────────────────────────────────────────────────────────────────────
    `history.replaceState`, NOT `router.replace`, AND THAT IS LOAD-BEARING.

    `router.replace` is a NAVIGATION. It re-enters the route, this component
    remounts, and `useState(startOnBoard ? …)` runs again against an address
    that no longer carries the parameter — so the visitor is thrown back to the
    intro a beat after arriving on the board. Measured 2026-09-16: an
    acceptance scenario that identified a visitor found the page showing "How to
    Earn Points" instead of their standing, seconds later.

    A shallow replace changes the address and nothing else: no round trip, no
    remount, no lost stage. The framework supports it explicitly for exactly
    this — updating the URL without re-rendering the route.
    ─────────────────────────────────────────────────────────────────────────
  */
  const stripped = useRef(false);
  useEffect(() => {
    if (!startOnBoard && !openIdentify) return;
    /*
      NO DEPENDENCY ARRAY, and that is the fix rather than an oversight
      (measured 2026-09-16).

      A SERVER ACTION PUTS THE PARAMETER BACK. Next's router holds its own idea
      of the current address — the one the route was entered with — and a shallow
      `replaceState` never tells it. The action's response carries a re-render
      for the URL the router knows, so the moment a visitor identifies, the
      address returns to `?view=board`: probed in the browser, it went clean
      after mount and back again on identification. A reload then skipped the
      arrival, which is exactly what stripping it exists to prevent, and the
      acceptance scenario that pins it failed on the CLICK rather than anywhere
      near the cause.

      Running after every render re-applies it. The ref is what keeps that from
      being a `replaceState` per live frame: once the address is clean it does
      nothing, and it wakes up only when something has put a query back.
    */
    if (window.location.search === "" && stripped.current) return;
    stripped.current = true;
    window.history.replaceState(
      null,
      "",
      `/events/${encodeURIComponent(slug)}/leaderboard`,
    );
  });

  if (stage === "intro") return <LeaderboardIntro />;
  if (stage === "onboarding") {
    return <EarnPointsOnboarding onContinue={() => setStage("board")} />;
  }

  const derived = deriveStanding(
    entries,
    standing?.entry_id,
    standing?.points ?? "0",
  );
  /*
    The LIVE place, not the one `/me` was read with: the board has moved since.

    THE TOTAL COMES FROM THE BOARD TOO, wherever the board can see the visitor
    (fixed 2026-09-21). The frame that moves their own total only INVALIDATES
    this query, so the entries arrive a round trip before the fresh read does
    and the previous standing is what `useQuery` holds meanwhile. Spreading
    `standing` and overriding only the rank and the gap left the card reading
    the total the visitor had before they earned, under a row already showing
    the new one — and the pill measuring from it. `deriveStanding` falls back to
    the read for somebody the twenty rows cannot carry.
  */
  const live: VisitorStanding | undefined =
    standing === undefined
      ? undefined
      : {
          ...standing,
          points: derived.points,
          rank: derived.rank,
          gap: derived.gap,
        };

  return (
    <main className="mx-auto flex w-full max-w-250 flex-col gap-10 px-4 py-8 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500 sm:gap-14 sm:px-6 sm:py-10">
      <LeaderboardHeader
        event={initial.event}
        right={
          live !== undefined ? (
            /*
              THE WAY OUT SITS BESIDE THE CHIP (FR-081, clarified 2026-09-16).

              Phones get handed around at a venue, and the person holding one
              should be able to stop the board calling them somebody else. The
              icon is the same one every staff surface uses; the WORDS are not,
              because there is no session here to end — see `forgetVisitor`.
            */
            <span className="flex items-center gap-1.5">
              <VisitorChip standing={live} onEdit={() => setRenaming(true)} />
              <SignOutButton
                label="Forget this device"
                title="Forget this device?"
                description="The board will stop showing your points on this phone until you enter your email again. Your points are not affected."
                confirmLabel="Yes, forget it"
                pending={forgetting}
                onConfirm={forget}
              />
            </span>
          ) : (
            <Button
              type="button"
              onClick={() => setIdentifying(true)}
              /*
                Design node 1515-29436, and the part that makes it: TWO glows in
                the brand crimson — one cast outwards and one INSET at the top,
                which is what gives the pill its lit-from-within look. The fill
                is the same crimson at half strength, so both glows read against
                it rather than disappearing into a solid button.

                Written against `--primary` rather than the design's literal
                #cb1c4f: in this route group that token IS the crimson
                (`leaderboard-theme`), and `color-mix` keeps the two shadows in
                step with it — the staff podium's convention.
              */
              className="h-auto gap-2.5 rounded-full border-0 bg-primary/50 px-4.5 py-3 text-xs font-bold tracking-[0.6px] text-white uppercase shadow-[0_4px_25px_color-mix(in_srgb,var(--primary)_40%,transparent),inset_0_4px_12px_color-mix(in_srgb,var(--primary)_40%,transparent)] hover:bg-primary/65"
            >
              COME JOIN US!
              <ArrowRight aria-hidden className="size-4" />
            </Button>
          )
        }
      />

      {live !== undefined ? (
        <div className="flex flex-col gap-6">
          <StandingCard
            points={live.points}
            // The LIVE gap, from `deriveStanding` — not the one `/me` was read
            // with. It is what both sentences count, so they move with the
            // board rather than with a reload (FR-025, FR-026, FR-028).
            gap={live.gap}
            countdown={<EventEndCountdown endsAt={live.ends_at} />}
          />
          <MissionBanner
            slug={slug}
            state={live.mission.state}
            pointsPerUpload={live.mission.points_per_upload}
          />
        </div>
      ) : null}

      <section
        aria-labelledby="leaderboard-title"
        className="flex flex-col gap-6"
      >
        <div className="flex flex-col items-center gap-1 text-center">
          <h1
            id="leaderboard-title"
            className="text-2xl font-bold tracking-[1.4px] text-primary"
          >
            LEADERBOARD
          </h1>
          <p className="text-base text-muted-foreground">
            Earn the most points to win the grand prize!
          </p>
        </div>

        {entries.length === 0 ? (
          <EmptyBoard />
        ) : (
          <>
            <div className="py-5">
              <PublicPodium entries={entries} ownEntryId={standing?.entry_id} />
            </div>
            <PublicStandingsList
              entries={entries}
              ownEntryId={standing?.entry_id}
            />
          </>
        )}
      </section>

      <IdentifyDialog
        eventId={eventId}
        open={identifying}
        onClose={() => setIdentifying(false)}
        onIdentified={() => setRecognised(true)}
      />

      {live !== undefined ? (
        <ChangeUsernameDialog
          eventId={eventId}
          currentName={live.username}
          open={renaming}
          onClose={() => setRenaming(false)}
          onIdentify={identifyAgain}
        />
      ) : null}
    </main>
  );
}

/** FR-006: with nobody on the board, say so instead of drawing empty furniture. */
function EmptyBoard() {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 rounded-[20px] border bg-card px-6 py-14 text-center"
    >
      <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/10">
        <Trophy aria-hidden className="size-7 text-primary" />
      </span>
      <p className="text-base font-semibold text-foreground">
        No points on the board yet
      </p>
      <p className="text-sm text-muted-foreground">
        The first points earned at the event will appear here.
      </p>
    </div>
  );
}
