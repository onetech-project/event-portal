/**
 * Paging and filter state for an admin list, held in the URL rather than in
 * component state (spec 021 FR-011).
 *
 * Filters live here too, not just the page. If they stayed in `useState`, a
 * shared link would land a colleague on page 3 of a *different* result set — the
 * position preserved and its meaning lost. One place for both is also what makes
 * "changing a filter returns to page 1" a single operation instead of two pieces
 * of state to keep in step (FR-010).
 *
 * These are pure functions, deliberately in a module with no `"use client"`
 * directive: the admin lists are server components (spec 017 FR-023) and read
 * their paging out of `searchParams` on the server. The hook that writes this
 * state back to the address bar is a client concern and lives in
 * `hooks/useListParams.ts`.
 */

import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from "@/types/common/paging";

/** The filters an admin list can carry. All optional, all plain strings. */
export type ListFilters = Record<string, string | undefined>;

export type ListState = {
  page: number;
  pageSize: number;
  filters: ListFilters;
};

/** Query keys that are paging, not filters. */
const PAGE_KEY = "page";
const SIZE_KEY = "page_size";

const MAX_PAGE_SIZE = PAGE_SIZES[PAGE_SIZES.length - 1];

/**
 * Parses a positive integer, rejecting anything a person might type that is not
 * one — blank, negative, fractional, non-numeric, or past what a number can hold
 * exactly. Returns null so the caller decides the fallback.
 */
function positiveInt(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n;
}

/**
 * Reads list state out of a query string, correcting rather than rejecting.
 *
 * The server clamps too, and is authoritative — this exists so the controls
 * render sensibly on the first paint, before any response has arrived.
 */
export function readListParams(search: URLSearchParams): ListState {
  const page = positiveInt(search.get(PAGE_KEY)) ?? 1;

  // Any size in range is honoured, not just the ones the control offers. The
  // server accepts 1..100, and a client that silently substituted its own
  // default for an off-menu value would display twenty rows under an address
  // claiming two — the address and the list have to agree about what is on
  // screen, or neither can be trusted.
  const requestedSize = positiveInt(search.get(SIZE_KEY));
  const pageSize =
    requestedSize === null
      ? DEFAULT_PAGE_SIZE
      : Math.min(requestedSize, MAX_PAGE_SIZE);

  const filters: ListFilters = {};
  search.forEach((value, key) => {
    if (key === PAGE_KEY || key === SIZE_KEY) return;
    // `?status=` is not a status filter — it is an empty box.
    if (value !== "") filters[key] = value;
  });

  return { page, pageSize, filters };
}

/**
 * The same, for a server component's `searchParams` prop.
 *
 * Next hands that prop as a plain object whose values may repeat, and a repeated
 * `?page=2&page_size=50&page=9` has to reach `readListParams` as the same
 * `URLSearchParams` a browser would have produced — otherwise the server and the
 * client disagree about which page the address names.
 */
export function readListParamsFrom(
  searchParams: Record<string, string | string[] | undefined>,
): ListState {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const one of value) search.append(key, one);
    } else {
      search.append(key, value);
    }
  }
  return readListParams(search);
}

/**
 * Renders list state as a query string for the address bar, omitting defaults so
 * a first visit stays clean and a shared address carries only what was chosen.
 */
export function toSearchString(state: ListState): string {
  const out = new URLSearchParams();
  if (state.page > 1) out.set(PAGE_KEY, String(state.page));
  if (state.pageSize !== DEFAULT_PAGE_SIZE)
    out.set(SIZE_KEY, String(state.pageSize));
  for (const [key, value] of Object.entries(state.filters)) {
    if (value) out.set(key, value);
  }
  return out.toString();
}

/**
 * Renders list state as a query string for the API. Unlike the address bar, this
 * always sends the paging explicitly: the client's idea of the default and the
 * server's are two separate constants, and relying on them agreeing is a bug
 * waiting for one of them to be retuned.
 */
export function buildListQuery(state: ListState): string {
  const out = new URLSearchParams();
  out.set(PAGE_KEY, String(state.page));
  out.set(SIZE_KEY, String(state.pageSize));
  for (const [key, value] of Object.entries(state.filters)) {
    if (value) out.set(key, value);
  }
  return out.toString();
}

/**
 * The page holding the first row of the old page, after a resize.
 *
 * Resizing without this drops an operator somewhere unrelated — going from page
 * 5 of 20 to a size of 100 would leave them on page 5 of 100, five hundred rows
 * past what they were reading.
 */
export function pageForNewSize(
  page: number,
  oldSize: number,
  newSize: number,
): number {
  const safePage = page < 1 ? 1 : page;
  if (oldSize === newSize) return safePage;
  const firstRow = (safePage - 1) * oldSize;
  return Math.floor(firstRow / newSize) + 1;
}
