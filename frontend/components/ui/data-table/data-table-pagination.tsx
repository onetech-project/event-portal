"use client";

import { type RowData, type Table } from "@tanstack/react-table";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React from "react";

import { type DataTableFeatures } from "@/lib/data-table/features";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PAGE_SIZES } from "@/types/common/paging";

/**
 * The pager, matched to the design (node 1568:31106).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO GROUPS, AND THE SHAPE IS THE DESIGN'S RATHER THAN shadcn's DEFAULT.
 *
 * LEFT  — a bordered square Prev, the page numbers, a bordered square Next.
 * RIGHT — "Showing X to Y of Z entries" and the page size.
 *
 * The previous version put the size control on the left and a "N of M row(s)
 * selected" line far left. Neither appears in the design, and the selection
 * count described a feature no table here uses.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## The URL is the position (spec 021 FR-011, spec 027 FR-174)
 *
 * With `useUrlPagination`, BOTH controls write to the address — `page` and
 * `limit` — and the server component re-runs. Nothing here holds the current
 * page: a position an operator cannot share or return to is only half a
 * position. Changing the size resets to page 1, because "page 9 of 50 rows"
 * means something different at 20 per page than at 100.
 */
interface DataTablePaginationProps<TData extends RowData> {
  table: Table<DataTableFeatures, TData>;
  showRowSelected?: boolean;
  useUrlPagination?: boolean;
  footerContent?: React.ReactNode;
}

export default function DataTablePagination<TData extends RowData>({
  table,
  useUrlPagination = true,
  footerContent,
}: DataTablePaginationProps<TData>) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  const pageIndex = table.store.state.pagination.pageIndex;
  const pageSize = table.store.state.pagination.pageSize;
  const currentPage = pageIndex + 1;
  const totalPages = table.getPageCount();
  const total = table.getRowCount();

  /*
    THE SERVED PAGE IS AUTHORITATIVE, AND THE ADDRESS IS CORRECTED TO MATCH.

    An out-of-range page is CLAMPED by the server rather than refused (spec 021
    FR-013): `?page=999` on a two-page list returns page 2. Left alone, the
    address would keep claiming 999 — so a reload, a share or a bookmark would
    all re-ask for a position that does not exist, and the operator could never
    tell where they actually were.

    The condition is deliberately NARROW — only a page that cannot exist, never
    merely one that disagrees with what is currently rendered. Those are not the
    same test, and the difference is a race: during a page-to-page navigation the
    address names the page being fetched while this component still holds the one
    on screen. A "they disagree" rule would read that instant as an error and
    `replace` the operator back to where they came from, cancelling their own
    click. An out-of-range page is not reachable that way, so this cannot fire
    mid-navigation.

    Only via `replace`: correcting a page must not add a history entry, or Back
    would walk through corrections instead of leaving the list.
  */
  React.useEffect(() => {
    if (!useUrlPagination) return;
    const asked = Number(searchParams?.get("page") ?? "1");
    if (!Number.isFinite(asked)) return;
    // Nothing to correct before the first page has been served: `totalPages` is
    // 0 until then, which would make every page look out of range.
    if (totalPages === 0) return;
    if (asked >= 1 && asked <= totalPages) return;

    const params = new URLSearchParams(searchParams?.toString() || "");
    params.set("page", String(currentPage));
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }, [
    currentPage,
    totalPages,
    pathname,
    router,
    searchParams,
    useUrlPagination,
  ]);

  const buildLink = React.useCallback(
    (nextPage: number, nextSize?: number) => {
      if (!useUrlPagination) return "#";
      const params = new URLSearchParams(searchParams?.toString() || "");
      params.set("page", String(nextPage));
      if (nextSize !== undefined) params.set("limit", String(nextSize));
      return `${pathname}?${params.toString()}`;
    },
    [pathname, searchParams, useUrlPagination],
  );

  const goToPage = (
    event: React.MouseEvent,
    page: number,
    allowed: boolean,
  ) => {
    if (!allowed) {
      event.preventDefault();
      return;
    }
    // Without URL paging the table owns its own position, so the click is
    // handled here and the href is inert.
    if (!useUrlPagination) {
      event.preventDefault();
      table.setPageIndex(page - 1);
    }
  };

  // The value is nullable because Base UI's Select can clear itself; a cleared
  // page size is not a size, so it is ignored rather than becoming NaN.
  const changeSize = (value: string | null) => {
    if (value === null) return;
    const size = Number(value);
    if (!useUrlPagination) {
      table.setPageSize(size);
      return;
    }
    // Back to page 1: the row that was on page 9 at twenty per page is not on
    // page 9 at a hundred, so keeping the number would move the operator
    // somewhere they did not ask to go.
    router.replace(buildLink(1, size), { scroll: false });
  };

  // The range this page actually shows. `to` is clamped because the last page
  // is usually short, and "showing 41 to 50 of 47" is a visible lie.
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min((pageIndex + 1) * pageSize, total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <nav aria-label="Pagination" className="flex items-center gap-6">
        {/*
          Where you are, for anyone who cannot see the highlighted number.

          The design shows position through styling alone, which says nothing to
          a screen reader — "1 2 3 … 10" read aloud is ten links with no
          indication which one you are on. `aria-current` marks the active link,
          and this states the whole position in one phrase.
        */}
        <span className="sr-only">
          Page {currentPage} of {totalPages}
        </span>
        <PagerStep
          href={buildLink(currentPage - 1)}
          onClick={(event) =>
            goToPage(event, currentPage - 1, table.getCanPreviousPage())
          }
          disabled={!table.getCanPreviousPage()}
          label="Previous page"
        >
          <ChevronLeft aria-hidden className="size-4" />
        </PagerStep>

        <ol className="flex items-center">
          {pageNumbers(currentPage, totalPages).map((page, index) =>
            page === "ellipsis" ? (
              <li
                key={`gap-${index}`}
                aria-hidden
                className="flex size-8 items-center justify-center text-xs font-semibold text-muted-foreground"
              >
                …
              </li>
            ) : (
              <li key={page}>
                <a
                  href={buildLink(page)}
                  onClick={(event) => goToPage(event, page, true)}
                  aria-current={page === currentPage ? "page" : undefined}
                  aria-label={`Page ${page}`}
                  className={`flex size-8 items-center justify-center rounded-[10px] text-xs font-semibold transition-colors ${
                    page === currentPage
                      ? "bg-foreground/6 text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {page}
                </a>
              </li>
            ),
          )}
        </ol>

        <PagerStep
          href={buildLink(currentPage + 1)}
          onClick={(event) =>
            goToPage(event, currentPage + 1, table.getCanNextPage())
          }
          disabled={!table.getCanNextPage()}
          label="Next page"
        >
          <ChevronRight aria-hidden className="size-4" />
        </PagerStep>
      </nav>

      <div className="flex items-center gap-4">
        {footerContent ?? (
          <p className="text-xs font-medium text-muted-foreground">
            Showing {from} to {to} of {total} entries
          </p>
        )}
        <Select value={String(pageSize)} onValueChange={changeSize}>
          <SelectTrigger
            aria-label="Rows per page"
            className="h-8 gap-2.5 rounded-lg border-border bg-card px-2.5 text-xs font-medium"
          >
            <SelectValue>Show {pageSize}</SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} align="end">
            {PAGE_SIZES.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

/** A bordered square step control. Prev and Next differ only by their glyph. */
function PagerStep({
  href,
  onClick,
  disabled,
  label,
  children,
}: Readonly<{
  href: string;
  onClick: (event: React.MouseEvent) => void;
  disabled: boolean;
  label: string;
  children: React.ReactNode;
}>) {
  return (
    <a
      href={href}
      onClick={onClick}
      aria-label={label}
      // `aria-disabled` rather than removing the href: the control keeps its
      // place in the tab order and announces WHY it does nothing, where a
      // rendered-inert span would just be silent.
      aria-disabled={disabled || undefined}
      className={`flex size-8 items-center justify-center rounded-lg border border-border text-muted-foreground transition-colors ${
        disabled
          ? "pointer-events-none opacity-50"
          : "hover:border-foreground/20 hover:text-foreground"
      }`}
    >
      {children}
    </a>
  );
}

/**
 * The page numbers, with gaps.
 *
 * Always shows the first and last page, and a window around the current one —
 * so an operator can always reach either end without walking, and always knows
 * how many pages there are.
 */
export function pageNumbers(
  current: number,
  total: number,
): (number | "ellipsis")[] {
  if (total <= 0) return [];
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 3) return [1, 2, 3, 4, "ellipsis", total];
  if (current >= total - 2) {
    return [1, "ellipsis", total - 3, total - 2, total - 1, total];
  }
  return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}
