import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { AttendeeAdmissionCards } from "@/components/shared/list-summary/attendee-admission-cards";
import { EMPTY_ATTENDEE_SUMMARY } from "@/lib/list-summary/empty-summaries";
import { AttendeeTable } from "@/components/super-admin/order/attendee-table";
import { AttendanceHeading } from "@/components/shared/list-summary/attendance-heading";
import { StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { AttendeeListSummary, AttendeeSummary } from "@/types/order/order";

/**
 * The event Admin's attendees (spec 027 FR-231).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO EVENT FILTER — SINGLE-EVENT BY DEFINITION.
 *
 * The Super Admin's version of this screen leads with an Event select. An Admin
 * holds one event, so theirs would be a control with one option; the scope
 * comes from their session and no parameter here could widen it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A standalone PAGE rather than a tab on the event detail (FR-231, reversed on
 * 2026-09-11 from a decision taken the same morning).
 *
 * A server component (frontend-architecture-refactor FR-023).
 */
export default async function AdminAttendeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const search = list.filters.search;
  // Every filter lives in the ADDRESS (FR-240), so a filtered view survives a
  // reload and can be shared. `readListParamsFrom` puts any unrecognised
  // parameter into `filters`, which is why these need no plumbing of their own.
  const type = list.filters.type;
  const status = list.filters.status;
  const scannedBy = list.filters.scanned_by;
  // THE NAME OF THE SCANNER THIS LIST IS FILTERED TO, and only when it is.
  // The header's window, as `YYYY-MM-DD` days (FR-264).
  const startDate = list.filters.start_date;
  const endDate = list.filters.end_date;
  const selectedScannerName = await scannerNameFor("admin", scannedBy);

  const query = buildListQuery(list);
  const queryClient = getQueryClient();
  const [failure, summary, eventName] = await Promise.all([
    loadAttendees(queryClient, query),
    loadSummary(query),
    ownEventName(),
  ]);

  return (
    <main className="mx-auto w-full flex-1 px-6 py-8">
      <AttendanceHeading
        eventName={eventName}
        start={startDate}
        end={endDate}
      />

      {/*
        TICKET HOLDERS, not the rows below: a slot exists from the moment
        someone books, so the list legitimately holds people who never paid
        (FR-235). The card says so itself.
      */}
      {/* Always rendered; zeros when the read failed (FR-255). */}
      <AttendeeAdmissionCards summary={summary ?? EMPTY_ATTENDEE_SUMMARY} />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          {/* No `events`: single-event by definition (FR-231, FR-240). */}
          <AttendeeTable
            query={query}
            scope="admin"
            search={search}
            type={type}
            status={status}
            scannedBy={scannedBy}
            selectedScannerName={selectedScannerName}
          />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list, or returns the reason there is nothing to show.
 *
 * The query key carries the scope, matching `useAdminAttendees`: one key
 * answering different rows in two workspaces would let the Admin's subset
 * appear in the Super Admin's list, where it would look plausible.
 */
async function loadAttendees(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: [...queryKeys.adminAttendees(query), "admin"],
      queryFn: () =>
        adminFetch<Page<AttendeeSummary>>(`/admin/attendees?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load attendees. Please try again.";
  }
}

/** Null on failure — the cards are a report over the list, not the list. */
async function loadSummary(query: string): Promise<AttendeeListSummary | null> {
  try {
    return await adminFetch<AttendeeListSummary>(
      `/admin/attendees/summary?${query}`,
    );
  } catch {
    return null;
  }
}

/**
 * One scanner's name, for the filter trigger. Undefined when nothing is filtered.
 *
 * IT READS ONE PAGE OF THE OPTIONS AND LOOKS THE ID UP IN IT. There is no
 * by-id endpoint, and adding a route to maintain for a label would be the wrong
 * trade — so this accepts that a scanner past the first page of options reads
 * "Selected scanner" until the control is opened.
 *
 * SWALLOWS ITS FAILURE: the name is a label on a control, and the list below it
 * is what the operator came for.
 */
async function scannerNameFor(
  scope: "admin" | "super-admin",
  scannedBy?: string,
  eventId?: string,
): Promise<string | undefined> {
  if (!scannedBy) return undefined;
  try {
    const params = new URLSearchParams({ page: "1", limit: "100" });
    if (scope === "super-admin" && eventId) params.set("event_id", eventId);
    const page = await adminFetch<Page<{ id: string; name: string }>>(
      `/${scope}/attendees/scanners?${params.toString()}`,
    );
    return page.items.find((s) => s.id === scannedBy)?.name;
  } catch {
    return undefined;
  }
}

/**
 * The Admin's own event name, for the header's caption (FR-264).
 *
 * NO ID IS PASSED, and there is no parameter that could carry one: `/admin/event`
 * resolves the event from the session (FR-230). That is the scoping, not a
 * convenience.
 *
 * SWALLOWS ITS FAILURE. The name is one segment of a caption; the list below is
 * what the operator came for, and the caption reads correctly without it.
 */
async function ownEventName(): Promise<string | undefined> {
  try {
    const event = await adminFetch<{ name: string }>("/admin/event");
    return event.name;
  } catch {
    return undefined;
  }
}
