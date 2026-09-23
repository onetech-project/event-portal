"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import type { EventBrand } from "@/types/event/event";

/**
 * The current event's brand mark, for the guest header (spec 031 FR-004).
 *
 * Fetched in the browser because the caller is a client leaf inside a layout
 * that sits above `events/[slug]/` and has no event to hand it — but fetched
 * from this application's own endpoint, never the API's (Principle X). The
 * sibling `useEventSocialLinks` does exactly this for the Help link, and this
 * hook is deliberately its twin rather than a new arrangement.
 *
 * `enabled: slug !== ""` keeps it idle on every page that names no single
 * event: the listing, the dead ends, the root not-found. NOTE what that implies
 * for callers — a disabled query in TanStack Query v5 sits at
 * `status: "pending"` FOREVER, so a caller that branched on `isPending` would
 * hide the mark permanently on those pages. Resolve from DATA presence alone.
 *
 * No retry, and a failure is the caller's business rather than this hook's:
 * chrome that cannot resolve its event wears the platform mark, which is the
 * same thing it wears on a page that names no event. The fallback is total, so
 * there is nothing here to report.
 */
export function useEventBrand(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventBrand(slug),
    queryFn: () =>
      apiFetch<EventBrand>(`/api/events/${encodeURIComponent(slug)}/brand`),
    enabled: slug !== "",
    retry: false,
  });
}
