"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { EventSummary } from "@/types/event/event";

/**
 * The published event listing, read from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r).
 *
 * The first paint costs nothing: the server fetched these rows and dehydrated
 * them into the page, so this resolves from the cache rather than issuing a
 * request. What it adds is renewal — a window-focus refetch once the freshness
 * window has passed, and a fetcher for an evicted entry (FR-005r-i).
 */
export function useEvents() {
  return useQuery({
    queryKey: queryKeys.events,
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001).
    queryFn: () => apiFetch<EventSummary[]>("/api/events"),
    staleTime: STALE_LIVE,
  });
}
