"use client";

import { useQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * One page of the fee master list, from the cache the page was hydrated with
 * (frontend-architecture-refactor FR-005r). Keyed on the query string it was fetched with (FR-005b).
 */
export function useAdminFees(query: string) {
  return useQuery({
    queryKey: queryKeys.adminFees(query),
    queryFn: () =>
      apiFetch<Page<FeeAdminView>>(
        `/api/super-admin/fees${query === "" ? "" : `?${query}`}`,
      ),
    staleTime: STALE_LIVE,
  });
}
