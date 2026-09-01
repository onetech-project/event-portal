"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import type { EventSocialLink } from "@/types/event/event";

/**
 * The current event's social channels, for the guest header and footer
 * (spec 024 US1-US3).
 *
 * Fetched in the browser because the two callers are client leaves inside a
 * layout that sits above `events/[slug]/` and has no event to hand them — but
 * fetched from this application's own endpoint, never the API's (frontend-architecture-refactor
 * FR-001).
 *
 * No retry, and an empty list on failure is the caller's business rather than
 * this hook's: chrome that cannot resolve its links renders no social row at
 * all, which is the same thing an event without links renders.
 */
export function useEventSocialLinks(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventSocialLinks(slug),
    queryFn: () =>
      apiFetch<EventSocialLink[]>(
        `/api/events/${encodeURIComponent(slug)}/social`,
      ),
    enabled: slug !== "",
    retry: false,
  });
}
