"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import { queryKeys } from "@/lib/query-key";
import { STALE_LIVE } from "@/lib/query-client";
import type { OrgOptionRow } from "@/types/points/admin";

/**
 * How many rows one page carries.
 *
 * Small on purpose: the list pages as the reader scrolls (FR-208), so a large
 * first request buys nothing but latency on a control most opens never scroll.
 */
const PAGE_SIZE = 10;

/** One selectable organisation, as a picker needs it. */
export type OrgOption = {
  id: string;
  name: string;
  /** The short identifier, shown UNDER the name in the picker's list rows. */
  code: string;
};

/**
 * The tenant or booth options a staff picker searches (spec 027 FR-198).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LAZY AND SERVER-SEARCHED, NOT A BOUNDED PREFETCH.
 *
 * The first implementation fetched both lists at `?limit=100` on the server and
 * passed them down as props. That loads every organisation to render a control
 * most opens never touch — and at 101 tenants it silently stops offering the one
 * being looked for, which is worse than slow because nothing on screen says so.
 *
 * Keyed on the query STRING (FR-005b), which carries both the search term and
 * the `event_id` a Super Admin chose, so two events' options cannot share a
 * cache entry.
 *
 * `enabled` is what makes it lazy: no request until the picker is open.
 *
 * PAGED, not one bounded slice (FR-208). The picker asks for the next page as
 * the reader scrolls, so every organisation is reachable without typing — which
 * is the failure a single `limit` still had, just further out: at page-size + 1
 * it stopped offering the one being looked for, with nothing on screen saying
 * so. The page is small (10) because a scroll is cheap and a large first request
 * is not.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ONE hook for both resources rather than two near-identical ones: they differ
 * by a path segment, and the debounce, the key shape and the `enabled` rule are
 * the parts that must not drift.
 */
export function useAdminOrganisationOptions({
  kind,
  search,
  eventID,
  superAdmin = false,
  enabled = true,
}: {
  kind: "tenants" | "booths";
  search: string;
  /** A Super Admin's chosen event. Absent on an Admin's surface (FR-044). */
  eventID?: string;
  /**
   * Which SURFACE is asking, which is what selects the upstream list.
   *
   * It used to be inferred from `event_id` alone, and that inference died with
   * FR-203: a Super Admin may now search every event's organisations WITHOUT
   * naming one, and an event-less request from them would otherwise be sent to
   * `/admin/tenants`, whose event comes from a session that has none.
   *
   * Sending it is not an escalation. `/super-admin/*` is permissioned to role 5
   * alone, so an Admin who claimed the wider surface is refused by the API
   * rather than by this hook (Principle X).
   */
  superAdmin?: boolean;
  enabled?: boolean;
}) {
  const params = new URLSearchParams();
  if (search.trim() !== "") params.set("query", search.trim());
  if (eventID) params.set("event_id", eventID);
  if (superAdmin) params.set("scope", "super-admin");
  const query = params.toString();

  const key =
    kind === "tenants"
      ? queryKeys.adminTenantOptions(query)
      : queryKeys.adminBoothOptions(query);

  const result = useInfiniteQuery({
    queryKey: key,
    initialPageParam: 1,
    // A full page means there may be another; a short one is the end. No total
    // is fetched to decide that — a count query per keystroke would cost more
    // than the page it describes.
    getNextPageParam: (last: OrgOption[], all) =>
      last.length < PAGE_SIZE ? undefined : all.length + 1,
    // This application's own endpoint, never the API's (Principle X). The
    // session travels as the cookie the browser cannot read.
    queryFn: async ({ pageParam }): Promise<OrgOption[]> => {
      const page = new URLSearchParams(query);
      page.set("page", String(pageParam));
      page.set("limit", String(PAGE_SIZE));
      const rows = await apiFetch<OrgOptionRow[] | { items: OrgOptionRow[] }>(
        `/api/admin/${kind}?${page.toString()}`,
      );
      // The Admin's surface answers with a PAGE and the Super Admin's with a
      // bare list — one is the management list scoped by session, the other the
      // options endpoint. Both are read here so the picker does not have to know
      // which surface it is on.
      const items = Array.isArray(rows) ? rows : rows.items;
      return items.map((o) => ({
        id: o.id,
        code: o.code ?? "",
        // The event QUALIFIES the name only while the list spans events
        // (FR-203). Scoped, it is redundant and would read as noise on every
        // row.
        name: eventID || !o.event_name ? o.name : `${o.name} — ${o.event_name}`,
      }));
    },
    staleTime: STALE_LIVE,
    enabled,
  });

  /*
    FLATTENED HERE, not at each call site.

    `useInfiniteQuery` hands back `{ pages: [[...], [...]] }`, and a picker wants
    a list. Three callers each writing `data?.pages.flat() ?? []` is three places
    to forget it — and the shape is this hook's business, not theirs.
  */
  return {
    options: result.data?.pages.flat() ?? [],
    isPending: result.isPending,
    isFetching: result.isFetching,
    hasMore: result.hasNextPage,
    loadingMore: result.isFetchingNextPage,
    loadMore: () => void result.fetchNextPage(),
  };
}
