/**
 * The one place a query client is made (frontend-architecture-refactor FR-005r, FR-005t).
 *
 * Two lifetimes, one set of defaults. On the server a client is made per
 * request — a shared one would leak one visitor's order into another's cache.
 * In the browser it is a singleton, so a render that suspends does not discard
 * the cache the page arrived with.
 *
 * The defaults live here rather than in the provider because the server side
 * has no provider: a server component builds its own client, prefetches into
 * it, and dehydrates it. If the two sides constructed their own defaults, the
 * freshness windows below would be exactly the thing that drifted.
 */

import { QueryClient } from "@tanstack/react-query";
import { cache } from "react";

/**
 * How long a live read counts as fresh (FR-005t).
 *
 * Not zero, and the reason is the whole point of hydrating: at zero, every
 * value the server just rendered is stale the instant it arrives, so the
 * browser re-requests it on mount and the cold load fetches the same rows
 * twice.
 *
 * It no longer has anything to do with the focus refetch, and once did — see
 * `refetchOnWindowFocus` below. This window now governs **mount** and nothing
 * else: whether a value the server just rendered is re-requested on arrival.
 */
export const STALE_LIVE = 30_000;

/**
 * Master reference data — the gender list, and any later list that varies by
 * nothing: not by event, not by order, not by guest, not by time (FR-005a-i).
 *
 * Effectively the session. Here the disabled focus refetch is the intent, not
 * a side effect: re-reading a fixed list on every navigation is work no screen
 * benefits from.
 */
export const STALE_MASTER = Infinity;

function makeQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: STALE_LIVE,
        /**
         * `"always"`, not `true` (FR-005t).
         *
         * ─────────────────────────────────────────────────────────────────────
         * The difference is the whole requirement. `true` refetches on focus
         * only for an entry that is ALREADY STALE, so with a 30-second window a
         * return to the tab twenty seconds after the last read did nothing —
         * the screen looked current and was not. `"always"` ignores the window.
         *
         * That also decouples two settings this file previously treated as one
         * decision. `staleTime` keeps its own, unrelated job: stopping a cold
         * load from re-requesting what the server just rendered. Focus is now
         * unconditional and the window no longer speaks to it.
         *
         * TWO EXCLUSIONS DEPEND ON THIS BEING EXPLICIT, because `"always"`
         * overrides a long window rather than deferring to it (FR-005t-i):
         *   - master reference data sets `refetchOnWindowFocus: false` itself —
         *     an `Infinity` stale time no longer switches it off;
         *   - the payment screen passes `refetchOnFocus: false` into
         *     `useOrderDetail`, because settlement arrives over the held-open
         *     stream and must have exactly one source (FR-005u, FR-005g).
         * ─────────────────────────────────────────────────────────────────────
         */
        refetchOnWindowFocus: "always",
        retry: 1,
      },
    },
  });
}

/**
 * One client per server request, not per call.
 *
 * `cache()` memoises for the lifetime of a single render pass, which is what
 * lets a route's metadata resolve a read and its page reuse the result instead
 * of fetching it twice (SC-041). A plain factory would hand each caller its own
 * cache and quietly double every upstream read.
 */
const serverQueryClient = cache(makeQueryClient);

let browserQueryClient: QueryClient | undefined;

/**
 * The client for this request (server) or this tab (browser).
 *
 * `typeof window` rather than a build flag: the same module is imported from
 * both sides, and the branch has to be evaluated at runtime for that to work.
 */
export function getQueryClient(): QueryClient {
  if (typeof window === "undefined") return serverQueryClient();
  browserQueryClient ??= makeQueryClient();
  return browserQueryClient;
}
