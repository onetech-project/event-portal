"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { STALE_LIVE } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * One event's ticket types, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r-ii).
 *
 * The quota and the sold buckets move because GUESTS act — a booking takes
 * seats, an expiry gives them back — so this half of the event-detail screen
 * has to be able to renew itself without a navigation. The event record it sits
 * beside moves only because this admin acts, and stays a prop for that reason.
 *
 * `STALE_LIVE` rather than the client default: at `staleTime: 0` the entry is
 * stale the moment it arrives, so the browser would re-request what the server
 * had just rendered and replace the figures milliseconds later (FR-005t).

 * ─────────────────────────────────────────────────────────────────────────────
 * THE WORKSPACE PICKS THE ROUTE, AND IT IS NOT COSMETIC.
 *
 * This hook used to refetch from `/api/super-admin/…` whichever workspace
 * mounted it. An event Admin does not hold the Super Admin's permission, so
 * that refetch 403s — and `auth.Authorize` fails CLOSED, so React Query keeps
 * the stale entry rather than erroring visibly. The page still looked right,
 * because the SERVER had hydrated it from the Admin's own route; only renewal
 * was broken, which is the half nothing was watching.
 *
 * Found while restoring Delete (spec 027 FR-245): the delete succeeded and the
 * row stayed on screen. The defect predates that work.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function useAdminEventTicketTypes(
  eventId: string,
  workspace: "admin" | "super-admin" = "super-admin",
) {
  return useQuery({
    queryKey: queryKeys.adminTicketTypes(eventId),
    // This application's own endpoint, never the API's (FR-001).
    queryFn: () =>
      apiFetch<TicketTypeAdminView[]>(
        workspace === "admin"
          ? "/api/admin/event/ticket-types"
          : `/api/super-admin/events/${encodeURIComponent(eventId)}/ticket-types`,
      ),
    staleTime: STALE_LIVE,
  });
}
