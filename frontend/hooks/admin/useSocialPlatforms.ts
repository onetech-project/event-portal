"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { SocialPlatform } from "@/types/event/event";

/**
 * The social platform master list, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r).
 *
 * Every row, retired ones included: this is the only screen that can restore
 * one, so it reads the admin projection rather than the guest-facing list.
 */
export function useSocialPlatforms() {
  return useQuery({
    queryKey: queryKeys.socialPlatforms,
    queryFn: () => apiFetch<SocialPlatform[]>("/api/super-admin/social-media"),
    staleTime: STALE_LIVE,
  });
}
