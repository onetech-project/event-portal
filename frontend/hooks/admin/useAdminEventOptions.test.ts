import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualReactQuery from "@tanstack/react-query";

/** Typed at the read site, so the mock needs no unused parameters. */
const askedPaths = () => apiFetch.mock.calls as unknown as [string][];

const apiFetch = vi.hoisted(() =>
  vi.fn(async () => [{ id: "e1", name: "MANJO Jakarta" }]),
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

const { useAdminEventOptions } = await import("./useAdminEventOptions");

/**
 * The events a staff picker offers (spec 027 FR-199, FR-208).
 *
 * Exercised by CALLING it: what is worth asserting is the request, the paging
 * arithmetic and the `enabled` gate, none of which needs a component tree.
 */
describe("useAdminEventOptions", () => {
  // Both mocks accumulate across tests; a stale first call would be read as
  // this test's request and the page number would always look like 1.
  beforeEach(() => {
    captured.length = 0;
    apiFetch.mockClear();
  });

  it("asks this application's own route, never the API", async () => {
    useAdminEventOptions();
    await captured[0]?.queryFn({ pageParam: 1 });

    expect(String(askedPaths()[0]?.[0])).toStartWith(
      "/api/super-admin/events/options?",
    );
  });

  /**
   * FR-208: a PAGE, not the catalogue. The endpoint returns every event when no
   * `limit` is sent — which is what the admin order and attendee filters rely
   * on — so a picker that forgot to send one would quietly fetch all of them.
   */
  it("asks for one small page and says which", async () => {
    useAdminEventOptions(true, "  jakarta  ");
    await captured[0]?.queryFn({ pageParam: 2 });

    const asked = new URLSearchParams(
      String(askedPaths()[0]?.[0]).split("?")[1],
    );
    expect(asked.get("page")).toBe("2");
    expect(asked.get("limit")).toBe("10");
    // Trimmed: a search box's stray spaces are not part of the term.
    expect(asked.get("query")).toBe("jakarta");
  });

  /** A blank search sends no `query` at all, rather than an empty one. */
  it("omits the query when nothing has been typed", async () => {
    useAdminEventOptions(true, "   ");
    await captured[0]?.queryFn({ pageParam: 1 });

    const asked = new URLSearchParams(
      String(askedPaths()[0]?.[0]).split("?")[1],
    );
    expect(asked.get("query")).toBeNull();
  });

  /**
   * A FULL page means there may be another; a short one is the end. No count is
   * fetched to decide that — a total per keystroke would cost more than the page
   * it describes.
   */
  it("stops paging when a page comes back short", () => {
    useAdminEventOptions();
    const { getNextPageParam } = captured[0]!;

    expect(getNextPageParam(new Array(10).fill({}), [[]])).toBe(2);
    expect(getNextPageParam(new Array(9).fill({}), [[]])).toBeUndefined();
  });

  /** Keyed on the SEARCH, so two terms cannot share one cache entry (FR-005b). */
  it("keys on the search term", () => {
    useAdminEventOptions(true, "jakarta");
    useAdminEventOptions(true, "bandung");

    expect(captured[0]?.queryKey).not.toEqual(captured[1]?.queryKey);
  });

  /** Nothing is fetched until the picker is opened (FR-208). */
  it("does not run while disabled", () => {
    useAdminEventOptions(false);
    expect(captured[0]?.enabled).toBe(false);
  });
});
