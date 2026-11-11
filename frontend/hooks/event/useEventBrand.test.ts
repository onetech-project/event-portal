import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { stubGlobal } from "@/lib/test/globals";
import { useEventBrand } from "./useEventBrand";

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return createElement(QueryClientProvider, { client }, children);
}

describe("useEventBrand", () => {
  it("reads this application's own endpoint, not the API's", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () =>
        new Response(
          JSON.stringify({ name: "MANJO 2026", logo_url: "https://c/l.png" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );
    stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useEventBrand("manjo-2026"), {
      wrapper: Providers,
    });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data).toEqual({
      name: "MANJO 2026",
      logo_url: "https://c/l.png",
    });
    // Principle X: the browser addresses this application, never the ticketing
    // API. The path is what proves it.
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/events/manjo-2026/brand",
    );
  });

  it("encodes a slug that needs it", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      async () =>
        new Response(JSON.stringify({ name: "x", logo_url: null }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    stubGlobal("fetch", fetchMock);

    renderHook(() => useEventBrand("a b/c"), { wrapper: Providers });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("a%20b%2Fc");
  });

  /*
    FR-005: no event named, no request. The listing and every dead end land
    here.

    Note what the query's STATE is in this case, because a caller must not read
    it as "loading": a disabled query in TanStack Query v5 stays `pending`
    forever. `data` staying undefined is the only signal worth branching on.
  */
  it("does not fetch when no event is named", () => {
    const fetchMock = vi.fn<() => Promise<Response>>();
    stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useEventBrand(""), {
      wrapper: Providers,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
  });
});
