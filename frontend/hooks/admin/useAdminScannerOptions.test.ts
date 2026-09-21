import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualReactQuery from "@tanstack/react-query";

/** Typed at the read site, so the mock needs no unused parameters. */
const askedPaths = () => apiFetch.mock.calls as unknown as [string][];

const apiFetch = vi.hoisted(() =>
  vi.fn(async () => ({
    items: [{ id: "u1", name: "Budi Santoso" }],
    page: 1,
    limit: 10,
    total: 1,
    total_pages: 1,
  })),
);
vi.mock("@/lib/client/api", () => ({ apiFetch }));

type Captured = {
  queryKey: unknown[];
  enabled: boolean;
  initialPageParam: number;
  getNextPageParam: (last: unknown[], all: unknown[][]) => number | undefined;
  queryFn: (ctx: { pageParam: number }) => Promise<unknown>;
};

const captured: Captured[] = [];
/*
  SPREAD the real module, never replace it. A bare replacement drops
  `QueryClient` and `QueryClientProvider`, which other files in the same run
  import — and bun's module mocks are process-wide, so this file would break
  tests that never mention it.
*/
vi.mock("@tanstack/react-query", async () => {
  const actual = await vi.importActual<typeof actualReactQuery>(
    "@tanstack/react-query",
  );
  return {
    ...actual,
    useInfiniteQuery: (options: Captured) => {
      captured.push(options);
      return { data: undefined, isPending: true, isFetching: false };
    },
  };
});

const { useAdminScannerOptions } = await import("./useAdminScannerOptions");

/**
 * Who could have admitted a ticket here (spec 027 FR-268).
 *
 * Exercised by CALLING it: what is worth asserting is the request, the scope
 * rule and the `enabled` gate, none of which needs a component tree.
 */
describe("useAdminScannerOptions", () => {
  beforeEach(() => {
    captured.length = 0;
    apiFetch.mockClear();
  });

  it("asks this application's own route, never the API", async () => {
    useAdminScannerOptions({ scope: "super-admin", eventId: "e1" });
    await captured[0]?.queryFn({ pageParam: 1 });

    expect(String(askedPaths()[0]?.[0])).toStartWith(
      "/api/super-admin/attendees/scanners?",
    );
  });

  /**
   * THE SUPER ADMIN'S COPY CARRIES THE EVENT; THE ADMIN'S MUST NOT.
   *
   * The Admin's route takes its scope from the session and strips any event a
   * caller supplies, so sending one would be offering a scope the API is built
   * to ignore.
   */
  it("sends the event only on the Super Admin's copy", async () => {
    useAdminScannerOptions({ scope: "super-admin", eventId: "e1" });
    await captured[0]?.queryFn({ pageParam: 1 });
    expect(String(askedPaths()[0]?.[0])).toContain("event_id=e1");

    captured.length = 0;
    apiFetch.mockClear();

    useAdminScannerOptions({ scope: "admin" });
    await captured[0]?.queryFn({ pageParam: 1 });
    expect(String(askedPaths()[0]?.[0])).not.toContain("event_id");
  });

  /**
   * LAZY, and `enabled` is what makes it so — three filters each loading on
   * mount is the bounded prefetch `AsyncCombobox` exists to replace.
   */
  it("asks for nothing until the caller says it has been opened", () => {
    useAdminScannerOptions({ scope: "admin", enabled: false });

    expect(captured[0]?.enabled).toBe(false);
  });

  /**
   * THE EVENT NARROWS; IT DOES NOT GATE (decided 2026-09-14).
   *
   * This asserted the opposite until then — the query stayed disabled for a
   * Super Admin with no event, and the filter showed "Choose an event first"
   * over an empty list. A filter that will not open until another filter is set
   * reads as broken, so it now opens on every event's scanners.
   */
  it("opens for a Super Admin who has chosen no event", () => {
    useAdminScannerOptions({ scope: "super-admin", enabled: true });

    expect(captured[0]?.enabled).toBe(true);
  });

  it("sends no event when none is chosen, so the API spans them all", async () => {
    useAdminScannerOptions({ scope: "super-admin", enabled: true });
    await captured[0]?.queryFn({ pageParam: 1 });

    expect(String(askedPaths()[0]?.[0])).not.toContain("event_id");
  });

  /**
   * A full page means there may be another; a short one is the end. No count
   * query, which would cost more than the page it describes.
   */
  it("stops paging on a short page", () => {
    useAdminScannerOptions({ scope: "admin" });
    const next = captured[0]!.getNextPageParam;

    expect(next(new Array(10).fill({}), [[]])).toBe(2);
    expect(next(new Array(3).fill({}), [[]])).toBeUndefined();
  });

  /** Two searches, and two scopes, must not share a cache entry (FR-005b). */
  it("keys on the scope, the event and the search", () => {
    useAdminScannerOptions({ scope: "admin", eventId: "e1", search: "budi" });

    expect(captured[0]?.queryKey).toContain("admin");
    expect(captured[0]?.queryKey).toContain("e1");
    expect(captured[0]?.queryKey).toContain("budi");
  });
});
