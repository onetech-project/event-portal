import { describe, expect, it } from "bun:test";

import { importFresh, stubGlobal } from "@/lib/test/globals";

import { STALE_LIVE, STALE_MASTER } from "./query-client";

type QueryClientModule = typeof import("./query-client");

/**
 * The factory's two lifetimes, and the defaults that must not drift between
 * them (frontend-architecture-refactor FR-005r, FR-005t).
 *
 * The module holds the browser singleton in module scope, so each branch is
 * exercised through a fresh import rather than by mutating `window`.
 *
 * `importFresh` replaces the module-registry reset the previous runner had and
 * this one does not: it caches by resolved specifier, so a query suffix yields a
 * module evaluated from scratch (research R41). The `window` stub is undone by
 * the preload, so this file needs no teardown of its own.
 */
describe("getQueryClient", () => {
  it("makes a new client per call on the server", async () => {
    stubGlobal("window", undefined);
    const { getQueryClient } =
      await importFresh<QueryClientModule>("@/lib/query-client");

    // A shared server client would carry one request's order into the next
    // request's cache.
    expect(getQueryClient()).not.toBe(getQueryClient());
  });

  it("reuses one client in the browser", async () => {
    const { getQueryClient } =
      await importFresh<QueryClientModule>("@/lib/query-client");

    // A second client would discard the cache the page was hydrated with.
    expect(getQueryClient()).toBe(getQueryClient());
  });

  it("refetches on focus ALWAYS, not merely when the entry is stale", async () => {
    const { getQueryClient } =
      await importFresh<QueryClientModule>("@/lib/query-client");
    const defaults = getQueryClient().getDefaultOptions().queries;

    expect(defaults?.staleTime).toBe(STALE_LIVE);

    // `true` would refetch only an already-stale entry, so a return to the tab
    // inside the freshness window would do nothing and the screen would look
    // current while being up to STALE_LIVE old (FR-005t). The string is the
    // requirement; this is not a stylistic choice between two truthy values.
    expect(defaults?.refetchOnWindowFocus).toBe("always");
    expect(defaults?.refetchOnWindowFocus).not.toBe(true);
  });

  it("keeps the freshness window independent of the focus refetch", () => {
    // These two were once one decision, because focus fired only on a stale
    // entry. Under `"always"` they are separable, and the window's remaining
    // job is mount: stopping a cold load from re-requesting what the server
    // just rendered (FR-005t).
    expect(STALE_LIVE).toBeGreaterThan(0);
    expect(STALE_LIVE).toBeLessThan(STALE_MASTER);
    expect(STALE_MASTER).toBe(Infinity);
  });

  it("leaves master data to switch its own focus refetch off", async () => {
    const { getQueryClient } =
      await importFresh<QueryClientModule>("@/lib/query-client");
    const defaults = getQueryClient().getDefaultOptions().queries;

    // The pin that matters most here: because the default ignores staleness, an
    // `Infinity` window no longer disables anything. Master reference data must
    // pass `refetchOnWindowFocus: false` itself (FR-005t-i, see useGenders), and
    // this asserts the default it is overriding really is the unconditional one.
    expect(defaults?.refetchOnWindowFocus).toBe("always");
    expect(STALE_MASTER).toBe(Infinity);
  });
});
