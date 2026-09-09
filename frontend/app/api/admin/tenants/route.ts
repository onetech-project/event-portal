import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { OrgOptionRow } from "@/types/points/admin";

/**
 * The tenant options a staff picker searches (spec 027 FR-198).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A ROUTE HANDLER, BECAUSE A CLIENT COMPONENT CANNOT REACH THE API.
 *
 * The picker loads lazily and searches on the server, so the read has to be
 * repeatable from the browser — and the browser has no API address and cannot
 * read the session cookie (Principle X). A GET route handler is exactly the
 * caller the frontend admits for that.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE SURFACE CHOOSES THE UPSTREAM, and that is safe rather than clever: an
 * event Admin's `/admin/tenants` takes the event from their session (FR-044),
 * while a Super Admin is bound to none. Claiming the wider surface is not an
 * escalation — `/super-admin/tenants` is permissioned to role 5 alone, so an
 * Admin who sent `scope=super-admin` is refused by the API rather than by this
 * file.
 *
 * It was `event_id` that chose, until FR-203 made a Super Admin's search span
 * every event: an event-less request from them would have gone to
 * `/admin/tenants`, whose event comes from a session that has none. An
 * `event_id` still implies the wider surface, because only a Super Admin ever
 * sends one.
 */
export async function GET(request: NextRequest) {
  // Copied, because `scope` is this application's own routing hint and means
  // nothing upstream. Everything else travels verbatim: the parameters are part
  // of the query key (FR-005b), and a refetch that dropped them would answer one
  // search to a cache entry meaning another.
  const params = new URLSearchParams(request.nextUrl.searchParams);
  const superAdmin =
    params.get("scope") === "super-admin" || params.get("event_id") !== null;
  params.delete("scope");
  const query = params.toString();
  const upstream = superAdmin ? "/super-admin/tenants" : "/admin/tenants";

  return proxyRead(() =>
    adminFetch<OrgOptionRow[] | { items: OrgOptionRow[] }>(
      `${upstream}${query === "" ? "" : `?${query}`}`,
    ),
  );
}
