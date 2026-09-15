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
  // `event_id` IS DROPPED, not forwarded. The Admin's scope comes from their
  // session upstream; a proxy passing one along would be offering a scope the
  // API is built to refuse, and the refusal would read as a bug in this file.
  const params = new URLSearchParams(request.nextUrl.searchParams);
  params.delete("event_id");
  const query = params.toString();

  return proxyRead(() =>
    adminFetch<AttendeeListSummary>(
      `/admin/attendees/summary${query === "" ? "" : `?${query}`}`,
    ),
  );
}
