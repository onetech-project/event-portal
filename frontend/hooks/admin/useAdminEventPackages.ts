"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { STALE_LIVE } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import type { PackageAdminView } from "@/types/ticket/package";

/**
 * One event's packages, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r-ii).
 *
 * Its own key and its own handler rather than a composite with the ticket types
 * above: a package's availability is derived from its constituents' remaining
 * quota, so the two move together often — but a shared key would refetch this
 * list every time a ticket type changed, and would make either list's failure
 * the other's.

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
export function useAdminEventPackages(
  eventId: string,
  workspace: "admin" | "super-admin" = "super-admin",
) {
  return useQuery({
    queryKey: queryKeys.adminPackages(eventId),
    queryFn: () =>
      apiFetch<PackageAdminView[]>(
        workspace === "admin"
          ? "/api/admin/event/packages"
          : `/api/super-admin/events/${encodeURIComponent(eventId)}/packages`,
      ),
    staleTime: STALE_LIVE,
  });
}
