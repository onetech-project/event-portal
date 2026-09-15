import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * The event Admin's own ticket types (spec 027 FR-231, FR-245).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ADMIN WORKSPACE NEEDED ITS OWN READ, AND HAD NONE.
 *
 * `useAdminEventTicketTypes` refetched from `/api/super-admin/events/:id/…`
 * whichever workspace mounted it. An event Admin does not hold the Super
 * Admin's permission, so that refetch 403s — and `auth.Authorize` fails CLOSED,
 * so React Query simply keeps the stale entry. The page looked fine because the
 * SERVER had hydrated it from `/admin/ticket-types`; only a refresh was broken.
 *
 * Found while restoring Delete (FR-245): the delete succeeded and the row
 * stayed on screen, because the refetch that should have removed it never
 * landed. The defect predates that work — every create and edit from this
 * workspace had it too.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * NO `event_id` PARAMETER. The API route forces the event from the session, so
 * there is nothing here that could widen the scope.
 */
export async function GET() {
  return proxyRead(() =>
    adminFetch<TicketTypeAdminView[]>("/admin/ticket-types"),
  );
}
