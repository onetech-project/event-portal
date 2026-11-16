import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { EventMark } from "@/components/layout/event-mark";
import { MissionForm } from "@/components/visitor/points/mission-form";
import { ApiError, apiFetch } from "@/lib/server/api";
import { readVisitorToken } from "@/lib/server/visitor";
import type { EventDetail } from "@/types/event/event";
import type { VisitorStanding } from "@/types/points/visitor";

/**
 * The Instagram Story mission (spec 029 FR-042–FR-055).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A VISITOR THIS DEVICE DOES NOT KNOW IS SENT BACK, NOT REFUSED.
 *
 * The mission belongs to one identified visitor, so without the cookie there is
 * nothing to show — and a bare "identify yourself" page would be a second place
 * to ask the same question. Instead the board answers it: `?view=board&identify=1`
 * lands on the leaderboard with the dialog already open (FR-042), and the same
 * happens for a token the API no longer accepts.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The mission's STATE comes from `/me`, computed by the API, so this page and
 * the refusal a submission would receive cannot disagree about whether the
 * visitor may claim.
 */
export default async function MissionPage({
  params,
}: Readonly<{ params: Promise<{ slug: string }> }>) {
  const { slug } = await params;
  const board = `/events/${encodeURIComponent(slug)}/leaderboard`;

  const event = await apiFetch<EventDetail>(
    `/event/${encodeURIComponent(slug)}`,
  );
  const visitorToken = await readVisitorToken(event.id);
  if (visitorToken === null) redirect(`${board}?view=board&identify=1`);

  let standing: VisitorStanding;
  try {
    standing = await apiFetch<VisitorStanding>(
      `/leaderboard/${encodeURIComponent(event.id)}/me`,
      { visitorToken },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      redirect(`${board}?view=board&identify=1`);
    }
    throw error;
  }

  return (
    /*
      The board's own width (`max-w-250`), not this page's old reading column:
      the design draws one card spanning the same content the leaderboard does,
      and a mission half as wide as the board it returns to reads as a different
      surface (nodes 548-2004, 694-2515).
    */
    <main className="mx-auto flex w-full max-w-250 flex-col gap-8 px-4 py-8 sm:px-6">
      {/*
        WHOSE EVENT THIS IS (spec 031 FR-006). The mission had no header at all,
        so a visitor arriving here — or returning to a backgrounded tab — saw a
        claim form belonging to nothing in particular.

        Server-rendered from the event this page ALREADY reads, so there is no
        second fetch and no swap after hydration. `LeaderboardHeader` is not
        reused: its right-hand slot is the board's visitor chip, and the mission
        has no such state to show. An event with no logo wears the Manjo mark
        here, alone, as every other surface does (spec 033 FR-006).
      */}
      <header>
        <EventMark
          name={event.name}
          logoUrl={event.logo_url}
          className="h-12 max-w-40 sm:h-15.5"
        />
      </header>

      {/*
        THE HEADING IS THE PAGE'S, OUTSIDE THE CARD (node 548-2006), with the
        way back as a square icon button beside it rather than a line of text
        above it. The accessible name stays a sentence — an arrow alone
        announces nothing, and this is the only way out of the mission.
      */}
      <div className="flex items-center gap-4">
        <Link
          href={`${board}?view=board`}
          aria-label="Back to the leaderboard"
          className="flex size-10 shrink-0 items-center justify-center rounded-xl border bg-white/5 text-foreground transition hover:bg-white/10"
        >
          <ArrowLeft aria-hidden className="size-4" />
        </Link>
        <h1 className="text-xl font-extrabold tracking-[1px] text-foreground">
          Claim Mission Instagram Story
        </h1>
      </div>

      <MissionForm
        eventId={event.id}
        slug={slug}
        state={standing.mission.state}
        pointsPerUpload={standing.mission.points_per_upload}
        // The EVENT'S OWN NAME is the event's half of "Must tag <event> and Manjo"
        // (FR-080), and it comes from the read this page already makes. The
        // accounts to follow come from the mission, so the page and the
        // submission it would make cannot disagree about who they are.
        eventName={event.name}
        accounts={standing.mission.accounts}
      />
    </main>
  );
}
