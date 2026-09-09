import { readListParams } from "@/lib/admin/list-params";
import type { Page } from "@/types/common/paging";

/**
 * One staff list's server-side page and search, read off the address.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE PLACE, BECAUSE SIX SCREENS MUST AGREE ABOUT WHAT A PAGE IS (FR-174).
 *
 * Every admin list now pages, searches and filters on the SERVER through
 * `page`, `limit` and `query`. Written out at each page, the sixth screen would
 * eventually spell one of them differently and only that screen would be wrong
 * — silently, because a query parameter the API does not recognise is ignored
 * rather than refused.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Filters ride along unchanged: `?status=PAID` reaches the API as it was
 * written, because a filter belongs to the list that declares it and this
 * function has no business knowing which are valid.
 */
export type ListPageRequest = {
  /** The API query string, `?` included, ready to append to a path. */
  search: string;
  /** What was typed, for the search box to render. */
  query: string;
  page: number;
  limit: number;
};

export function readListPage(
  raw: Record<string, string | string[] | undefined>,
): ListPageRequest {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    // A repeated key (`?page=2&page=9`) arrives as an array. The FIRST wins,
    // matching `readListParams` — the address and the rows have to agree about
    // what is on screen.
    const single = Array.isArray(value) ? value[0] : value;
    if (single !== undefined && single !== "") params.set(key, single);
  }

  const { page, pageSize, filters } = readListParams(params);
  const query = params.get("query") ?? "";

  const search = new URLSearchParams({
    page: String(page),
    limit: String(pageSize),
  });
  for (const [key, value] of Object.entries(filters)) {
    // `query` is set below from its trimmed form; every other filter passes
    // through untouched.
    if (key !== "query" && value !== undefined) search.set(key, value);
  }
  if (query.trim() !== "") search.set("query", query);

  return { search: `?${search.toString()}`, query, page, limit: pageSize };
}

/**
 * An empty page, for a screen whose fetch could not run at all.
 *
 * A list that failed to load must still render its pager and its search box —
 * replacing the whole screen would take away the controls an operator needs to
 * try something else.
 */
export function emptyPage<T>(limit: number): Page<T> {
  return { items: [], page: 1, limit, total: 0, total_pages: 0 };
}
