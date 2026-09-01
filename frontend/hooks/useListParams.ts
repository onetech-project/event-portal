"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

import {
  buildListQuery,
  pageForNewSize,
  readListParams,
  toSearchString,
  type ListFilters,
  type ListState,
} from "@/lib/admin/list-params";
import type { ListParams } from "@/types/common/paging";

/**
 * The writable half of an admin list's paging state (spec 021 FR-011).
 *
 * The list itself is a server component and reads the page out of `searchParams`
 * (see `lib/admin/list-params.ts`). This hook is what the controls beside it use
 * to *change* that: every setter rewrites the address, and the server component
 * re-runs with the new query. Nothing here holds the current page — the URL does,
 * because a position an operator cannot share or return to is only half a
 * position.
 *
 * FILTERS are not set from here. `SearchParamSelect` and `SearchParamInput` own
 * that, because they are what an operator actually touches, and each resets the
 * page as it writes (FR-010). A second setter here would be a second place the
 * reset could be forgotten — and the one nobody would notice, because nothing
 * would call it.
 */

export type { ListFilters, ListState };

export type ListParamsController = ListState & {
  /** Just the paging, for passing to a query hook. */
  params: ListParams;
  /** The query string to send to the API. */
  query: string;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  /**
   * Accepts the server's clamped page as authoritative. Called with what the
   * response actually served, so a stale bookmark corrects itself in the address
   * bar instead of showing a position the rows did not come from (FR-013).
   */
  syncServedPage: (served: number) => void;
};

export function useListParams(): ListParamsController {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const state = useMemo(
    () => readListParams(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  const write = useCallback(
    (next: ListState) => {
      const query = toSearchString(next);
      // replace, not push: walking ten pages should not bury the previous screen
      // under ten history entries, while Back still leaves the list.
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    },
    [pathname, router],
  );

  const setPage = useCallback(
    (page: number) => write({ ...state, page: page < 1 ? 1 : page }),
    [state, write],
  );

  const setPageSize = useCallback(
    (size: number) =>
      write({
        ...state,
        page: pageForNewSize(state.page, state.pageSize, size),
        pageSize: size,
      }),
    [state, write],
  );

  const syncServedPage = useCallback(
    (served: number) => {
      if (served >= 1 && served !== state.page)
        write({ ...state, page: served });
    },
    [state, write],
  );

  return {
    ...state,
    params: { page: state.page, pageSize: state.pageSize },
    query: buildListQuery(state),
    setPage,
    setPageSize,
    syncServedPage,
  };
}
