"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import type { EventTerms } from "@/types/event/event";

/**
 * The event's current Terms & Conditions, fetched when the dialog opens.
 *
 * Interactive rather than one-shot, which is why it survived US1: the document
 * is read only if a guest opens the gate, and fetching it on every event page
 * would pay for it for everyone who never does.
 *
 * No retry: an event without authored terms answers 404002 every time, and the
 * dialog words that case rather than spinning.
 */
export function useEventTerms(slug: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.eventTerms(slug),
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001).
    queryFn: () =>
      apiFetch<EventTerms>(`/api/events/${encodeURIComponent(slug)}/terms`),
    enabled: enabled && slug !== "",
    retry: false,
  });
}
