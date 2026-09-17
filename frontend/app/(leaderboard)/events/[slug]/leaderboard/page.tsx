import { LeaderboardExperience } from "@/components/visitor/points/leaderboard-experience";
import { ApiError, apiFetch } from "@/lib/server/api";
import { readVisitorToken } from "@/lib/server/visitor";
import type { EventDetail } from "@/types/event/event";
import type { PublicBoard, VisitorStanding } from "@/types/points/visitor";

/**
 * An event's public leaderboard (spec 029 FR-001 to FR-030).
 *
 * A server component. It reads the board once so the page arrives with figures
 * in it, and — when this device has identified a visitor — their standing too,
 * so a recognised visitor never sees the anonymous board flash first.
 *
 * The token is read HERE and never handed down: the cookie is HttpOnly and the
 * page passes the ANSWER, not the credential (Principle X, XII).
 *
 * The event is read again after the layout resolved it: a layout cannot hand
 * data to its page, and the public event read is answered from the API's cache.
 * An unknown or unpublished slug never reaches this far — the layout 404s it.
 */
export default async function EventLeaderboardPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    view?: string | string[];
    identify?: string | string[];
  }>;
}>) {
  const [{ slug }, { view, identify }] = await Promise.all([
    params,
    searchParams,
  ]);

  const event = await apiFetch<EventDetail>(
    `/event/${encodeURIComponent(slug)}`,
  );
  const board = await apiFetch<PublicBoard>(
    `/leaderboard/${encodeURIComponent(event.id)}`,
  );

  return (
    <LeaderboardExperience
      initial={board}
      slug={slug}
      initialStanding={await standingOf(event.id)}
      // FR-003: the mission page returns here with `?view=board`, and that
      // arrival does not replay the intro.
      startOnBoard={view === "board"}
      // FR-042: the mission page sends an unidentified visitor back with the
      // dialog already open, rather than to a board that asks nothing.
      openIdentify={identify === "1"}
    />
  );
}

/**
 * The visitor's standing, or null when this device has not identified one.
 *
 * A token the API no longer accepts is treated as no token: it expires after
 * thirty days, and a board that failed to render because of it would be worse
 * than one that offers "COME JOIN US!" again. The cookie is left in place —
 * clearing it is a write, and a page may not perform one.
 */
async function standingOf(eventId: string): Promise<VisitorStanding | null> {
  const visitorToken = await readVisitorToken(eventId);
  if (visitorToken === null) return null;
  try {
    return await apiFetch<VisitorStanding>(
      `/leaderboard/${encodeURIComponent(eventId)}/me`,
      { visitorToken },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}
