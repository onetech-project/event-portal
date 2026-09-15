import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * The event Admin's fee list (spec 027 FR-228): the UNION of the active GLOBAL
 * rows and the caller's own event's, each carrying its `scope` and whether the
 * caller may edit it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A ROUTE HANDLER, BECAUSE A CLIENT COMPONENT CANNOT REACH THE API.
 *
 * The Fee tab refetches after every write, so the read has to be repeatable
 * from the browser — and the browser has no API address and cannot read the
 * session cookie (Principle X).
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THERE IS DELIBERATELY NO `event_id` HERE, not even forwarded. The Admin's
 * event comes from their session upstream, and the API refuses a request that
 * names one. A proxy that accepted an event id and passed it along would be
 * offering a scope the API is built to refuse, and the refusal would read as a
 * bug in this file.
 */
export async function GET(request: NextRequest) {
  // The paging parameters travel verbatim, because they are part of the query
  // key (FR-005b): a refetch that dropped them would answer page 1 to a cache
  // entry that means page 2. `event_id` is dropped on purpose — see above.
  const params = new URLSearchParams(request.nextUrl.searchParams);
  params.delete("event_id");
  const query = params.toString();

  return proxyRead(() =>
    adminFetch<Page<FeeAdminView>>(
      `/admin/fees${query === "" ? "" : `?${query}`}`,
    ),
  );
}
