import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { Page } from "@/types/common/paging";
import type { ScannerOption } from "@/types/order/order";

/**
 * The Super Admin's copy of the Scanner filter's options (spec 027 FR-268).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `event_id` IS REQUIRED HERE, AND FORWARDED — the opposite of every other
 * Super Admin list route, which widens to all events when it is absent.
 *
 * "Every gate keeper on every event" is not a set any Scanner filter wants: the
 * column names who admitted tickets on ONE event, so a cross-event option list
 * would offer people who could never appear in it. The API refuses the request
 * without one, and this handler forwards rather than second-guessing that — a
 * check here would be a second, divergent rule.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.toString();

  return proxyRead(() =>
    adminFetch<Page<ScannerOption>>(
      `/super-admin/attendees/scanners${query === "" ? "" : `?${query}`}`,
    ),
  );
}
