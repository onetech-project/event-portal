import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { EventOption } from "@/types/event/event";

/**
 * The events a Super Admin may place a staff account on (spec 027 FR-199).
 *
 * A route handler because the picker is a client component, and a client
 * component cannot reach the API: the browser has no API address and cannot read
 * the session cookie (Principle X).
 *
 * The WHOLE catalogue, not a page — the API returns it in selector form for that
 * reason, and a paged picker that offered only the first twenty events could not
 * name the twenty-first.
 */
export async function GET() {
  return proxyRead(() =>
    adminFetch<EventOption[]>("/super-admin/events/options"),
  );
}
