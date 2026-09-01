/**
 * Paging, shared by every admin list (spec 021).
 *
 * In `types/common` rather than under one domain because Orders, Attendees,
 * Events and Fees all page the same way, and a copy per domain is how four
 * lists end up disagreeing about what a page is.
 */

/**
 * One page of an admin list, as returned inside the standard envelope's `data`.
 *
 * `page` and `page_size` are what the server actually served, not what was
 * asked for: an out-of-range page is corrected to the last one rather than
 * refused, so a caller that echoes its own request would display a position the
 * rows do not come from.
 */
export type Page<T> = {
  items: T[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
};

/** Page sizes the admin console offers. The server caps at the largest of these. */
export const PAGE_SIZES = [20, 50, 100] as const;

/** Applied when no page size has been chosen. */
export const DEFAULT_PAGE_SIZE = 20;

/** Paging state a list page holds, and sends on every list request. */
export type ListParams = {
  page: number;
  pageSize: number;
};
