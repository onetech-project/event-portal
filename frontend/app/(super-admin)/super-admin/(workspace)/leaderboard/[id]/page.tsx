import { notFound } from "next/navigation";
import { connection } from "next/server";

import { LeaderboardView } from "@/components/admin/leaderboard/leaderboard-view";
import { LeaderboardEventPicker } from "@/components/super-admin/leaderboard/leaderboard-event-picker";
import { readListParams } from "@/lib/admin/list-params";
import { API_CODES, ApiError, adminFetch } from "@/lib/server/api";
import type { EventAdminView } from "@/types/event/event";
import type { Leaderboard } from "@/types/points/admin";

/**
 * One event's leaderboard, for a Super Admin.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT IS THE ADDRESS, BECAUSE THE CREDENTIAL CARRIES NONE.
 *
 * The Admin's page names no event: their API routes read it from the session.
 * A Super Admin's session is GLOBAL, so the same routes would look for an event
 * that is not there. Every read and write on this screen therefore names the
 * event — this page's reads with `id`, and the client islands below through
 * `useStaffEventSurface`, which reads the same `[id]`. The segment is named
 * `id` for that reason, and renaming it breaks all of them at once.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The SCREEN is the Admin's own `LeaderboardView`, with three additions only
 * this console has: the event picker, the event's id (which keys its islands,
 * so a switch starts them over), and the event's status (so "Open
 * Leaderboard" is offered only where the public board would answer).
 *
 * Any status is served — draft, published, finished. A duration is often set
 * before an event opens, and a dispute is often settled after it closes.
 *
 * The query handling is the Admin page's: `query`, `page` and `limit` go from
 * the address straight to the API (FR-171, FR-174).
 */
export default async function SuperAdminLeaderboardPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  // THE REQUEST-TIME DEPENDENCY, STATED rather than left to the dynamic `[id]`
  // to imply — `user-management/page.tsx` has the reasoning, and ends by asking
  // every super-admin page reading through `adminFetch` for this line.
  await connection();

  const { id } = await params;
  const resolved = await searchParams;
  const address = new URLSearchParams();
  for (const [key, value] of Object.entries(resolved)) {
    // A repeated key arrives as an array. The FIRST wins, as on the Admin's
    // page — the address and the rows have to agree about what is on screen.
    const single = Array.isArray(value) ? value[0] : value;
    if (single !== undefined && single !== "") address.set(key, single);
  }

  const { page, pageSize } = readListParams(address);
  const query = address.get("query") ?? "";

  const search = new URLSearchParams({
    page: String(page),
    limit: String(pageSize),
  });
  if (query.trim() !== "") search.set("query", query);

  // TOGETHER, as on the Admin's page: neither read depends on the other, and
  // either one can be the one that says the event does not exist.
  const [event, leaderboard] = await Promise.all([
    eventFor(id),
    boardFor(id, search),
  ]);

  // OUTSIDE any try: `notFound()` throws the framework's control-flow signal.
  if (event === MISSING || leaderboard === MISSING) notFound();

  return (
    // The Admin page's frame, for the Admin page's reason: a five-column table
    // and a podium want the full content width.
    <div className="w-full p-4">
      <LeaderboardView
        leaderboard={leaderboard}
        query={query}
        eventId={id}
        eventStart={event?.start_date}
        eventEnd={event?.end_date}
        eventSlug={event?.slug}
        eventStatus={event?.status}
        picker={<LeaderboardEventPicker eventId={id} eventName={event?.name} />}
      />
    </div>
  );
}

/** An event this address names and the API does not have. */
const MISSING = Symbol("missing");

/** Whether an API refusal is the envelope's "not found". */
function isNotFound(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === API_CODES.notFound;
}

/**
 * The event, for its name, dates, slug and status — or MISSING, or null when
 * the read failed for any other reason.
 *
 * TWO REFUSALS MEAN MISSING HERE. An unknown id is a 404; a MALFORMED one is a
 * 400 validation refusal from this route, where the leaderboard routes answer
 * 404 for both. Either way the address names nothing, and the console's 404
 * page says so where an error boundary would offer a retry that cannot work.
 *
 * NULL DEGRADES, as the Admin page's event read does: the picker falls back to
 * "Selected event", the duration calendars arrive unbounded, and there is no
 * public link. The ranking is what this page is for, and a ranking that loaded
 * has already established that the event exists.
 */
async function eventFor(
  id: string,
): Promise<EventAdminView | null | typeof MISSING> {
  try {
    return await adminFetch<EventAdminView>(
      `/super-admin/events/${encodeURIComponent(id)}`,
    );
  } catch (error) {
    if (isNotFound(error)) return MISSING;
    if (error instanceof ApiError && error.code === API_CODES.validation) {
      return MISSING;
    }
    return null;
  }
}

/**
 * The ranking — or MISSING. Anything else THROWS into the console's error
 * boundary, as the Admin page's ranking read does: there is no screen without
 * it.
 */
async function boardFor(
  id: string,
  search: URLSearchParams,
): Promise<Leaderboard | typeof MISSING> {
  try {
    return await adminFetch<Leaderboard>(
      `/super-admin/events/${encodeURIComponent(id)}/leaderboard?${search.toString()}`,
    );
  } catch (error) {
    if (isNotFound(error)) return MISSING;
    throw error;
  }
}
