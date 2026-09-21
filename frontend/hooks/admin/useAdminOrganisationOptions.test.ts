import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualReactQuery from "@tanstack/react-query";

/** Typed at the read site, so the mock itself needs no unused parameters. */
const askedPaths = () => apiFetch.mock.calls as unknown as [string][];

const apiFetch = vi.hoisted(() =>
  vi.fn(async () => ({
    items: [{ id: "t1", name: "Kopi Kita" }],
    page: 1,
    limit: 20,
    total: 1,
    total_pages: 1,
  })),
);
vi.mock("@/lib/client/api", () => ({ apiFetch }));

const { useAdminOrganisationOptions } =
  await import("./useAdminOrganisationOptions");

type Captured = {
  queryKey: unknown;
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

/**
 * The organisation options a staff picker searches (spec 027 FR-198).
 *
 * The hook is exercised by CALLING it rather than rendering, because what is
 * worth asserting is the key and the request it builds — neither of which needs
 * a component tree.
 */
describe("useAdminOrganisationOptions", () => {
  // Both mocks accumulate across tests; a stale first call would be read as this
  // test's request.
  beforeEach(() => {
    captured.length = 0;
    apiFetch.mockClear();
  });

  it("keys on the query string, so two events cannot share a cache entry", () => {
    useAdminOrganisationOptions({
      kind: "tenants",
      search: "kopi",
      eventID: "e-1",
    });
    useAdminOrganisationOptions({
      kind: "tenants",
      search: "kopi",
      eventID: "e-2",
    });

    expect(JSON.stringify(captured[0]?.queryKey)).not.toBe(
      JSON.stringify(captured[1]?.queryKey),
    );
  });

  it("separates tenants from booths in the key", () => {
    useAdminOrganisationOptions({ kind: "tenants", search: "" });
    useAdminOrganisationOptions({ kind: "booths", search: "" });

    expect(JSON.stringify(captured[0]?.queryKey)).not.toBe(
      JSON.stringify(captured[1]?.queryKey),
    );
  });

  /** `enabled` is what makes it lazy: no request until the caller says so. */
  it("does not run while disabled", () => {
    useAdminOrganisationOptions({
      kind: "tenants",
      search: "",
      enabled: false,
    });
    expect(captured[0]?.enabled).toBe(false);
  });

  it("asks this application's own route, never the API", async () => {
    useAdminOrganisationOptions({
      kind: "booths",
      search: "ring",
      eventID: "e-9",
    });
    await captured[0]?.queryFn({ pageParam: 1 });

    const asked = String(askedPaths()[0]?.[0]);
    expect(asked).toStartWith("/api/admin/booths?");
    expect(asked).toContain("query=ring");
    expect(asked).toContain("event_id=e-9");
  });

  /**
   * FR-208: a PAGE, and a small one. The list fetches the next as the reader
   * scrolls, so a large first request buys nothing but latency on a control most
   * opens never scroll.
   */
  it("asks for one small page and says which", async () => {
    useAdminOrganisationOptions({ kind: "tenants", search: "" });
    await captured[0]?.queryFn({ pageParam: 3 });

    const asked = new URLSearchParams(
      String(askedPaths()[0]?.[0]).split("?")[1],
    );
    expect(asked.get("page")).toBe("3");
    expect(asked.get("limit")).toBe("10");
  });

  /**
   * A FULL page means there may be another; a short one is the end. No count
   * query is issued to decide it — a total per keystroke would cost more than
   * the page it describes.
   */
  it("stops paging when a page comes back short", () => {
    useAdminOrganisationOptions({ kind: "tenants", search: "" });
    const { getNextPageParam } = captured[0]!;

    expect(getNextPageParam(new Array(10).fill({}), [[]])).toBe(2);
    expect(getNextPageParam(new Array(4).fill({}), [[]])).toBeUndefined();
  });
});
