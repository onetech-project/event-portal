import type { NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { EventOption } from "@/types/event/event";

/**
 * The events a Super Admin may place a staff account on, or filter a list by
 * (spec 027 FR-199, FR-208).
 *
 * A route handler because the picker is a client component, and a client
 * component cannot reach the API: the browser has no API address and cannot read
 * the session cookie (Principle X).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT FORWARDS THE QUERY STRING, AND IT DID NOT UNTIL 2026-09-14.
 *
 * This handler took no `request` at all and called the API with a bare path, so
 * `page`, `limit` and `query` were built by `useAdminEventOptions` and silently
 * discarded. Three things followed, none of which looked like this file:
 *
 *   - The typed search term never reached the API, so the combobox filtered
 *     nothing however much was typed.
 *   - Every "page" was the whole catalogue, so `getNextPageParam` — which stops
 *     when a page comes back shorter than the page size — never stopped.
 *   - With more than ten events, each scroll-triggered fetch appended the
 *     catalogue again and the list repeated itself.
 *
 * Its own test asserted the bare call, so the defect had a green test over it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `limit` DECIDES WHETHER THIS IS A PAGE OR THE WHOLE CATALOGUE, and that is the
 * API's rule rather than this file's: absent, it returns every event, which is
 * what a filter rendering into a plain select needs — a truncated one would be a
 * filter that quietly lies. Present, it returns that slice for the pickers that
 * load on open and page as the reader scrolls.
 *
 * So this forwards whatever arrived and decides nothing. A handler that imposed
 * a default `limit` here would turn every unpaged caller into a paged one
 * without their asking.
 */
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.toString();

  return proxyRead(() =>
    adminFetch<EventOption[]>(
      `/super-admin/events/options${query === "" ? "" : `?${query}`}`,
    ),
  );
}
