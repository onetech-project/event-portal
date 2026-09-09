import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
} from "@tanstack/react-table";

/**
 * Which TanStack Table features this project's data tables may use.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * v9 IS OPT-IN, AND THE OMISSIONS ARE THE POINT.
 *
 * In v8 every row model shipped whether or not a table used it. In v9 nothing
 * is included until it is registered here, and whatever is left out is
 * tree-shaken away — so this file is a bundle-size decision as much as a
 * capability one.
 *
 * That also means a column relying on an unregistered filter or sort function
 * fails at RUNTIME rather than at build: the function is simply not there.
 * Anything a column names must appear under `filterFns` or `sortFns` below.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * One shared object rather than one per table, because the `DataTable` wrapper
 * is generic over its data and cannot know which features a caller's columns
 * will reach for.
 */
export const features = tableFeatures({
  columnFilteringFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: { includesString: filterFn_includesString },
  // `basic` as well as the two string sorts: a numeric column (points, rank)
  // sorted with `alphanumeric` orders 10 before 9.
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    text: sortFn_text,
  },
});

/**
 * Pass as the FIRST generic argument to `ColumnDef`, `Column`, `Table` and
 * `Row`, so each knows which feature APIs exist. Omitting it is what produces
 * "Property 'getCanSort' does not exist on type 'Column_Core'".
 */
export type DataTableFeatures = typeof features;
