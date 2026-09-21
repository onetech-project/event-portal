import { LeaderboardView } from "@/components/admin/leaderboard/leaderboard-view";
import { adminFetch } from "@/lib/server/api";
import { readListParams } from "@/lib/admin/list-params";
import type { EventAdminView } from "@/types/event/event";
import type { Leaderboard } from "@/types/points/admin";

/**
 * The leaderboard (FR-130).
 *
 * A server component: the ranking is a READ, and a read renders its page. The
 * event is never named — the API takes it from the session (FR-109).
 *
 * ## The address is the query (FR-171, FR-174)
 *
 * `query`, `page` and `limit` come out of `searchParams` and go straight to the
 * API. Nothing is filtered or paged here, which is what lets a search reach
 * rows this page never received — and what makes a search shareable, since the
 * whole state of the screen is in the URL.
 *
 * What arrives is derived from the ledger whether or not a cache answered: the
 * cached ranking is an accelerator, and a flush costs latency and nothing else
 * (FR-136). Nothing on this page can tell which path served it, which is the
 * point.
 */
export default async function LeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(resolved)) {
    // A repeated key (`?page=2&page=9`) arrives as an array. The FIRST wins,
    // matching what `readListParams` does for the controls — the address and
    // the rows have to agree about what is on screen.
    const single = Array.isArray(value) ? value[0] : value;
    if (single !== undefined && single !== "") params.set(key, single);
  }

  const { page, pageSize } = readListParams(params);
  const query = params.get("query") ?? "";

  const search = new URLSearchParams({
    page: String(page),
    limit: String(pageSize),
  });
  if (query.trim() !== "") search.set("query", query);

  // TOGETHER: the ranking renders the page and the event only bounds one
  // dialog's calendars, so awaiting them in sequence would make the screen as
  // slow as their sum for a control most visits never open.
  const [leaderboard, event] = await Promise.all([
    adminFetch<Leaderboard>(`/admin/leaderboard?${search.toString()}`),
    eventDates(),
  ]);

  return (
    /*
      Wider than the other admin pages (max-w-2xl) because this one is a table
      with five columns and a podium — the design gives it the full content
      width, and squeezing it into a reading column is what made the old
      version a stack of cards.
    */
    <div className="w-full p-4">
      <LeaderboardView
        leaderboard={leaderboard}
        query={query}
        eventStart={event?.start_date}
        eventEnd={event?.end_date}
        eventSlug={event?.slug}
      />
    </div>
  );
}

/**
 * The Admin's own event, for the duration dialog's bounds (clarified
 * 2026-09-16) — or null when it cannot be read.
 *
 * CAUGHT, NEVER THROWN. The ranking is what this page is for; a failed second
 * read must not replace it with an error boundary. The calendars simply arrive
 * unbounded, and the API still refuses a duration outside the event's dates —
 * the rule survives, it just costs a round trip to hear.
 *
 * The instants travel down UNTOUCHED. Turning one into a calendar day is a
 * zone-dependent question, and the only zone that agrees with the calendar the
 * admin is looking at is the admin's own — so the dialog does it, in the
 * browser. See its `eventStart` prop.
 */
async function eventDates(): Promise<EventAdminView | null> {
  try {
    return await adminFetch<EventAdminView>("/admin/event");
  } catch {
    return null;
  }
}
