import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { Page } from "@/types/common/paging";
import type { ScannerOption } from "@/types/order/order";

/**
 * Who could have admitted a ticket at the event Admin's own event (spec 027
 * FR-268) — the options behind the Attendance Overview's Scanner filter.
 *
 * A route handler because the filter is a client component, and a client
 * component cannot reach the API: the browser has no API address and cannot read
 * the session cookie (Principle X).
 *
 * `event_id` IS DROPPED, not forwarded. This list is single-event by definition
 * and the API takes the scope from the session; passing one would offer a scope
 * the API is built to ignore, and the mismatch would read as a bug here.
 */
export async function GET(request: NextRequest) {
  const params = new URLSearchParams(request.nextUrl.searchParams);
  params.delete("event_id");
  const query = params.toString();

  return proxyRead(() =>
    adminFetch<Page<ScannerOption>>(
      `/admin/attendees/scanners${query === "" ? "" : `?${query}`}`,
    ),
  );
}
