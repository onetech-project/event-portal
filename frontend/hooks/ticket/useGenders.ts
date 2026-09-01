"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_MASTER } from "@/lib/query-client";
import type { GenderOption } from "@/types/order/visitor";

/**
 * The gender master list (frontend-architecture-refactor FR-005a-i).
 *
 * The one read whose exception is about where the value is *cached*, not where
 * it is fetched. It varies by nothing — not by event, order, guest or time — so
 * re-reading it on every navigation is work no screen benefits from.
 *
 * The **browser** fetches it, once per session, and holds it for that session
 * (FR-005a-ii, which superseded the seeding half of FR-005a-i). No server
 * component prefetches it and no page dehydrates it: seeding would cost a round
 * trip on every navigation that renders a form, for a list that cannot have
 * changed. The cost of the reversal is the select's loading state on first use.
 */
export function useGenders() {
  return useQuery({
    queryKey: queryKeys.genders,
    // This application's own endpoint, never the API's (frontend-architecture-refactor FR-001).
    queryFn: () => apiFetch<GenderOption[]>("/api/ticket/genders"),
    staleTime: STALE_MASTER,
    /**
     * Off explicitly, and it MUST stay explicit (FR-005t-i).
     *
     * This used to be off for free: the client refetched on focus only when an
     * entry was stale, and `STALE_MASTER` is `Infinity`, so this one never was.
     * The default is now `"always"`, which ignores the window — so without this
     * line a fixed list would be re-read every time the tab regained focus, for
     * a value that cannot have changed.
     *
     * The requirement was always that master data not refetch. What changed is
     * that it now has to be stated rather than inherited.
     */
    refetchOnWindowFocus: false,
  });
}
