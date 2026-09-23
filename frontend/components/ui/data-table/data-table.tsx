"use client";

import {
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnVisibilityState,
  type OnChangeFn,
  type PaginationState,
  type Row,
  type RowData,
  type SortingState,
  useTable,
} from "@tanstack/react-table";

import { features, type DataTableFeatures } from "@/lib/data-table/features";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import React from "react";
import DataTablePagination from "./data-table-pagination";
import DataTableViewOptions from "@/components/ui/data-table/data-table-view-options";

/*
 * Ported from TanStack Table v8 to v9 (2026-09-03).
 *
 * `package.json` already pinned ^9.2.4 while these files were written against
 * v8's API, so they did not compile at all: v9 removed `useReactTable`,
 * `get*RowModel` options and the standalone `flexRender`, and every `Column`
 * type now takes the feature set as its first generic. The registered features
 * live in `data-table-features.ts`.
 */
interface DataTableProps<TData extends RowData, TValue> {
  columns: ColumnDef<DataTableFeatures, TData, TValue>[];
  data: TData[];
  headerContent?: React.ReactNode;
  onRowClick?: (row: Row<DataTableFeatures, TData>) => void;
  selectedRowId?: string;
  getRowId?: (row: TData) => string;
  pageCount?: number;
  manualPagination?: boolean;
  pagination?: PaginationState;
  onPaginationChange?: OnChangeFn<PaginationState>;
  showRowSelected?: boolean;
  initialColumnVisibility?: ColumnVisibilityState;
  useUrlPagination?: boolean;
  hidePagination?: boolean;
  hideViewOptions?: boolean;
  footerContent?: React.ReactNode;
  /**
   * What the body says when there are no rows.
   *
   * A prop rather than a hardcoded "No results." because an empty table is not
   * always a failed search: the leaderboard's is often "only the top three have
   * scored", and a list told "no results" reads as broken when it is simply
   * early (spec 027 FR-172).
   */
  emptyContent?: React.ReactNode;
  /**
   * A class for one row, decided by the caller from its own data.
   *
   * A function rather than a static class because the interesting cases are
   * per-row and transient — the leaderboard uses it to animate a row that just
   * moved (spec 027 FR-177). The table stays ignorant of why.
   */
  rowClassName?: (row: TData) => string | undefined;
  /**
   * A ref callback per row, for a caller that has to MEASURE its rows — the
   * leaderboards hand this to `useRowFlip`, which translates a row back to
   * where it was and eases it to where it is (spec 029 FR-028).
   *
   * The same shape as `rowClassName` on purpose: both answer "what does this
   * row get", and a table that grew two different idioms for that would make
   * the next one a coin toss.
   */
  rowRef?: (
    row: TData,
  ) => ((node: HTMLTableRowElement | null) => void) | undefined;
}

/**
 * Whether a column has asked to be frozen against the horizontal scroll.
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * A COLUMN OPTS IN; THE SHELL DOES NOT DECIDE FOR IT (FR-257).
 *
 * These tables carry more columns than a narrow window fits — a ticket row alone
 * holds two date windows, one column per order status and the remaining figure —
 * so the row's controls are the first thing to scroll out of reach, on the
 * surface where they are most used.
 *
 * It lives HERE rather than in each table because one shared shell renders all
 * of them: a freeze applied per-table is one a new table silently does not get.
 * What each table still chooses is WHICH column, through `meta.frozen`.
 * ═════════════════════════════════════════════════════════════════════════════
 */
function isFrozen(column: { columnDef: { meta?: unknown } }): boolean {
  return (
    (column.columnDef.meta as { frozen?: boolean } | undefined)?.frozen === true
  );
}

/*
 * THE STICKY CELL NEEDS ITS OWN OPAQUE BACKGROUND, and the two rows do not share
 * one: the header row carries `bg-card`, the body sits on the container's
 * `bg-background`. A transparent sticky cell lets the columns it is meant to
 * float over read straight through it.
 *
 * The left border is not decoration either — without an edge, a frozen column
 * reads as the last column of a table that happens to have stopped scrolling.
 *
 * `w-px` SIZES THE COLUMN TO ITS CONTROLS. The table is `w-full`, and when its
 * columns do not fill that width the browser shares the slack between all of
 * them — this one included, which left a band of empty space beside a row's
 * buttons that grew with the window. A table cell never renders below its
 * min-content width, and every cell here is `whitespace-nowrap`, so the 1px is
 * a floor the content overrides: the column is exactly as wide as its buttons
 * and the scrolling columns take the slack instead.
 */
const FROZEN_CELL = "sticky right-0 z-10 w-px border-l border-border";

export default function DataTable<TData extends RowData, TValue>({
  columns,
  data,
  headerContent,
  onRowClick,
  selectedRowId,
  getRowId,
  pageCount,
  manualPagination,
  pagination,
  onPaginationChange,
  showRowSelected = true,
  initialColumnVisibility = {},
  useUrlPagination = true,
  hidePagination = false,
  hideViewOptions = false,
  footerContent,
  emptyContent,
  rowClassName,
  rowRef,
}: DataTableProps<TData, TValue>) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );
  const [columnVisibility, setColumnVisibility] =
    React.useState<ColumnVisibilityState>(initialColumnVisibility);
  const [rowSelection, setRowSelection] = React.useState({});

  const table = useTable({
    features,
    data,
    columns: columns as ColumnDef<DataTableFeatures, TData, unknown>[],
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    rowCount: pageCount,
    manualPagination,
    onPaginationChange,
    state: {
      sorting,
      columnFilters,
      columnVisibility,
      rowSelection,
      ...(pagination !== undefined && { pagination }),
    },
  });

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {headerContent || !hideViewOptions ? (
        <div className="flex items-end justify-between gap-4">
          {/*
            `min-w-0`: this is a flex item, so it defaults to `min-width: auto`
            and will not shrink below its content — a header with a search box
            and three filters then widens the card instead of wrapping inside it.
          */}
          <div className="min-w-0 flex-1">{headerContent}</div>
          {!hideViewOptions ? <DataTableViewOptions table={table} /> : null}
        </div>
      ) : null}
      {/*
        `bg-background`, NOT `bg-card` (spec 027 FR-183).

        The raised tone belongs to the HEADER ROW alone; the body sits on the
        page ground. Painting the whole container `bg-card` — which this did —
        gives header and body the same tone, and a header that matches its rows
        does not read as a header at all.
      */}
      <div className="overflow-x-auto rounded-xl border border-border bg-background">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="bg-card">
                {headerGroup.headers.map((header) => {
                  return (
                    <TableHead
                      key={header.id}
                      // Uppercase, small, letterspaced — the design's column
                      // labels. `text-muted-foreground` rather than a literal
                      // grey so the light theme is not an afterthought.
                      className={[
                        "text-xs font-bold uppercase tracking-wider text-muted-foreground",
                        isFrozen(header.column) ? `${FROZEN_CELL} bg-card` : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      {header.isPlaceholder ? null : (
                        <table.FlexRender header={header} />
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows?.length ? (
              table.getRowModel().rows.map((row) => (
                <TableRow
                  key={row.id}
                  ref={rowRef?.(row.original)}
                  data-state={
                    (row.getIsSelected() ||
                      (selectedRowId &&
                        getRowId?.(row.original) === selectedRowId)) &&
                    "selected"
                  }
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={[
                    onRowClick ? "cursor-pointer" : "",
                    rowClassName?.(row.original) ?? "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {row.getVisibleCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={
                        isFrozen(cell.column)
                          ? `${FROZEN_CELL} bg-background`
                          : undefined
                      }
                    >
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={columns.length}
                  className="h-24 text-center text-muted-foreground"
                >
                  {emptyContent ?? "No results."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {!hidePagination ? (
        <DataTablePagination
          table={table}
          showRowSelected={showRowSelected}
          useUrlPagination={useUrlPagination}
          footerContent={footerContent}
        />
      ) : null}
    </div>
  );
}
