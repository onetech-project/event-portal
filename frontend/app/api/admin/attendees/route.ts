import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { Page } from "@/types/common/paging";
import type { AttendeeSummary } from "@/types/order/order";

/**
 * The event Admin's attendee list (spec 027 FR-231).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A ROUTE HANDLER, BECAUSE A CLIENT COMPONENT CANNOT REACH THE API.
 *
 * The table refetches on focus — an attendee list moves as orders settle — so the
 * read has to be repeatable from the browser, and the browser has no API
 * address and cannot read the session cookie (Principle X).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `event_id` IS DROPPED, not forwarded. The Admin's list is single-event by
 * definition and the API forces the scope from the session; a proxy that passed
 * an event id along would be offering a scope the API is built to ignore, and
 * the mismatch would read as a bug in this file.
 */
export async function GET(request: NextRequest) {
  // Paging and filters travel verbatim, because they are part of the query key
  // (FR-005b): a refetch that dropped them would answer page 1 to a cache entry
  // that means page 2.
  const params = new URLSearchParams(request.nextUrl.searchParams);
  params.delete("event_id");
  const query = params.toString();

  return proxyRead(() =>
    adminFetch<Page<AttendeeSummary>>(
      `/admin/attendees${query === "" ? "" : `?${query}`}`,
    ),
  );
}
