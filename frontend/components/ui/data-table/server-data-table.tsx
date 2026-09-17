"use client";

import { type ColumnDef, type RowData } from "@tanstack/react-table";
import React from "react";

import DataTable from "@/components/ui/data-table/data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { Page } from "@/types/common/paging";

/**
 * A server-paged list: the table, the pager, and a header the caller supplies.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHAT IS SHARED IS THE TABLE AND THE PAGER. THE HEADER IS NOT (FR-183).
 *
 * `DataTable` needs six props to behave as a server-paged table — manual
 * pagination, the row count, the page state, and two switches turning off
 * features these lists do not use. Repeated at seven call sites, one of them
 * eventually gets `manualPagination` wrong and silently pages the page it was
 * given. That wiring is what this component exists to state once.
 *
 * The HEADER is deliberately not part of it. Three tenant screens alone draw
 * three different ones — `/admin/tenants` and the leaderboard have a search box
 * and nothing else, with their titles outside the card entirely; the tenant
 * Overview has a title and description to the left of its search; Team & Access
 * has a title and description and no search at all. No set of named slots covers
 * those without growing an option per screen, which is divergence wearing a
 * shared component's name. So each screen builds its own and hands it over.
 *
 * Two things a caller still MUST do rather than choose:
 *
 *   - a search box in that header is `SearchParamInput`. It debounces, writes to
 *     the address, resets the page, and wraps the write in a transition so rows
 *     stay on screen instead of blanking on every keystroke. None of that is
 *     worth re-implementing per screen.
 *   - the surrounding `Card` belongs to the PAGE, not to this component. The
 *     tenant list puts its title and button outside the card while both detail
 *     tabs put theirs inside, and a component owning the card cannot express
 *     both without a prop meaning "actually, not like that".
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function ServerDataTable<TData extends RowData, TValue>({
  columns,
  page,
  header,
  emptyContent,
  rowClassName,
  rowRef,
}: Readonly<{
  columns: ColumnDef<DataTableFeatures, TData, TValue>[];
  /** One page as the API served it — not a bare array. */
  page: Page<TData>;
  /**
   * Rendered above the table, unchanged. Whatever this screen's header is —
   * a search box, a title and a description, both, or nothing.
   */
  header?: React.ReactNode;
  emptyContent?: React.ReactNode;
  rowClassName?: (row: TData) => string | undefined;
  /** Per-row ref, for a caller that measures its rows (see `DataTable`). */
  rowRef?: (
    row: TData,
  ) => ((node: HTMLTableRowElement | null) => void) | undefined;
}>) {
  return (
    <DataTable
      columns={columns}
      data={page.items}
      // These two are off for every list here: no column-visibility menu, and
      // no row selection to count. A screen that wants either should say so
      // rather than inherit it.
      hideViewOptions
      showRowSelected={false}
      // MANUAL, because the rows on screen are one page the server chose.
      // Left automatic, the table would page the page.
      manualPagination
      pageCount={page.total}
      pagination={{
        pageIndex: Math.max(page.page - 1, 0),
        pageSize: page.limit,
      }}
      emptyContent={emptyContent}
      rowClassName={rowClassName}
      rowRef={rowRef}
      headerContent={header}
    />
  );
}
