import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { AttendeeListSummary } from "@/types/order/order";

/**
 * The attendee list's summary cards (spec 027 FR-235).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A ROUTE HANDLER, BECAUSE A CLIENT COMPONENT CANNOT REACH THE API.
 *
 * The cards refetch alongside the list they sit above, and the browser has no
 * API address and cannot read the session cookie (Principle X).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE `status` FILTER IS FORWARDED AND THEN IGNORED UPSTREAM. That is not a
 * waste: it lets a client send ONE filter object to the list and its summary,
 * and the rule about which filters narrow the counts lives in one place — the
 * service — rather than in a proxy that strips a parameter for reasons this
 * file could not explain.
 */
export async function GET(request: NextRequest) {
  // Every filter travels verbatim, the event among them: this surface spans
  // events and the filter is how an operator narrows it.
  const query = request.nextUrl.searchParams.toString();

  return proxyRead(() =>
    adminFetch<AttendeeListSummary>(
      `/super-admin/attendees/summary${query === "" ? "" : `?${query}`}`,
    ),
  );
}
