"use client";

import { useEffect } from "react";

import { PaginationSection } from "@/components/layout/pagination-section";
import { useListParams } from "@/hooks/useListParams";

/**
 * The paging control, wired to the address bar (spec 021 FR-011).
 *
 * The list above it is a server component: it read the page out of `searchParams`
 * and was handed the rows the API served. This is the small client half that can
 * *change* that position, and it is one component rather than one per list so an
 * operator who has used Orders needs no second explanation for Attendees (SC-005).
 *
 * The numbers are the server's, never a local guess — see `syncServedPage` below.
 */
export function ListPagination({
  page,
  pageSize,
  total,
  totalPages,
  className,
}: {
  /** The page actually served, which is not always the page that was asked for. */
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  className?: string;
}) {
  const { setPage, setPageSize, syncServedPage } = useListParams();

  // Deleting the last row on the last page must not strand an operator on an
  // empty table: the server clamps to the last page that still has rows, and the
  // address bar adopts what it served rather than keeping a position the rows did
  // not come from (FR-013).
  useEffect(() => {
    syncServedPage(page);
  }, [page, syncServedPage]);

  return (
    <PaginationSection
      page={page}
      pageSize={pageSize}
      total={total}
      totalPages={totalPages}
      onPageChange={setPage}
      onPageSizeChange={setPageSize}
      className={className}
    />
  );
}
