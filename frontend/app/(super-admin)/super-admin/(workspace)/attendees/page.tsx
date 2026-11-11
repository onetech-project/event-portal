import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { AttendeeTable } from "@/components/super-admin/order/attendee-table";
import { AttendeeAdmissionCards } from "@/components/shared/list-summary/attendee-admission-cards";
import { EMPTY_ATTENDEE_SUMMARY } from "@/lib/list-summary/empty-summaries";
import { AttendanceHeading } from "@/components/shared/list-summary/attendance-heading";
import { StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { AttendeeListSummary, AttendeeSummary } from "@/types/order/order";

/**
 * A server component (frontend-architecture-refactor FR-023, FR-005a).
 *
 * Both reads happen here, on the server, with the admin's credential never
 * leaving it. The event filter arrives as a search parameter rather than as
 * component state, which is what makes that possible — see `SearchParamSelect`.
 * Page and size arrive the same way (spec 021 FR-011), so a shared address
 * reopens this exact view rather than page N of some other result set.
 */
export default async function AdminAttendeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const eventId = list.filters.event_id;
  const search = list.filters.search;
  // Every filter lives in the ADDRESS (FR-240), so a filtered view survives a
  // reload and can be shared. `readListParamsFrom` puts any unrecognised
  // parameter into `filters`, which is why these need no plumbing of their own.
  const type = list.filters.type;
  const status = list.filters.status;
  const scannedBy = list.filters.scanned_by;
  // The header's window, as `YYYY-MM-DD` days. `buildListQuery` forwards them
  // to the API untouched, and the API widens a bare `end_date` to the end of
  // that day (FR-264).
  const startDate = list.filters.start_date;
  const endDate = list.filters.end_date;
  // As above; the event scopes which options can answer.
  const selectedScannerName = await scannerNameFor(
    "super-admin",
    scannedBy,
    eventId,
  );

  // Both together: the filter's options and the rows it filters are independent
  // reads, and awaiting them in sequence would make the page as slow as their
  // sum for no reason.
  const query = buildListQuery(list);
  const queryClient = getQueryClient();

  // THE EVENT CATALOGUE IS NO LONGER FETCHED HERE (spec 027 FR-269).
  //
  // This page used to read every event on the server and hand the list down as a
  // prop, so a console with three hundred events paid for all of them on every
  // page load — to render a control most visits never open. The filter is a lazy
  // combobox now: nothing until it is opened, then a page at a time, searched by
  // the server.
  // THE NAME OF THE EVENT THIS LIST IS FILTERED TO, and only when it is.
  //
  // The filter is a lazy combobox now (FR-269), so on a shared link or a reload
  // it holds an id it has no name for until someone opens it. One lookup for one
  // event is what lets the trigger say "MANJO Jakarta" rather than "Selected
  // event" — and it costs nothing on the unfiltered view, which is most of them.
  const selectedEventName = await eventNameFor(eventId);

  const [failure, summary] = await Promise.all([
    loadAttendees(queryClient, query),
    loadSummary(query),
  ]);

  return (
    <main className="mx-auto w-full flex-1 px-6 py-8">
      <AttendanceHeading
        eventName={selectedEventName}
        start={startDate}
        end={endDate}
      />

      {/* TICKET HOLDERS, not the rows below (FR-235). */}
      {/* Always rendered; zeros when the read failed (FR-255). */}
      <AttendeeAdmissionCards summary={summary ?? EMPTY_ATTENDEE_SUMMARY} />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <AttendeeTable
            query={query}
            eventId={eventId}
            search={search}
            type={type}
            status={status}
            scannedBy={scannedBy}
            selectedScannerName={selectedScannerName}
            showEventFilter
            selectedEventName={selectedEventName}
          />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list into the request's query cache, or returns the
 * reason there is nothing to show.
 *
 * Caught rather than thrown, so a failed read renders this page's own message in
 * place of the table instead of replacing the whole screen with an error
 * boundary — which is what the client version did, and is the behaviour worth
 * preserving. `fetchQuery` rather than `prefetchQuery` is what makes that
 * branch reachable at all (research R14).
 */
async function loadAttendees(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      // The SCOPE is part of the key (spec 027 FR-231). The Admin's copy of
      // this list answers a strict subset for the same query string, so one
      // key serving both would let the narrower answer render here — where it
      // would look entirely plausible.
      queryKey: [...queryKeys.adminAttendees(query), "super-admin"],
      queryFn: () =>
        adminFetch<Page<AttendeeSummary>>(`/super-admin/attendees?${query}`),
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
      `/super-admin/attendees/summary?${query}`,
    );
  } catch {
    return null;
  }
}

/**
 * One event's name, for the filter trigger. Undefined when nothing is filtered.
 *
 * SWALLOWS ITS FAILURE ON PURPOSE. The name is a label on a control; the list
 * below it is what the operator came for. A failed lookup leaves the trigger
 * reading "Selected event", which is worse than the name and far better than an
 * error screen over a list that loaded perfectly well.
 */
async function eventNameFor(eventId?: string): Promise<string | undefined> {
  if (!eventId) return undefined;
  try {
    const event = await adminFetch<{ name: string }>(
      `/super-admin/events/${eventId}`,
    );
    return event.name;
  } catch {
    return undefined;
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
