import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

const { GET } = await import("./route");

/**
 * The events a Super Admin may place a staff account on (spec 027 FR-199).
 *
 * The route exists because the picker is a client component and a client
 * component cannot reach the API (Principle X).
 */
describe("GET /api/super-admin/events/options", () => {
  /**
   * The request shape Next hands a route handler.
   *
   * Only `nextUrl` is needed, and a plain `Request` does not carry it — the same
   * shape the sibling attendee route tests use.
   */
  function req(query = "") {
    return {
      nextUrl: new URL(
        `http://app.test/api/super-admin/events/options${query}`,
      ),
    } as never;
  }

  beforeEach(() => {
    adminFetch.mockReset();
    adminFetch.mockResolvedValue([{ id: "e1", name: "MANJO Jakarta" }]);
  });

  /**
   * THIS TEST ASSERTED THE DEFECT UNTIL 2026-09-14.
   *
   * It read `await GET()` with no request and expected a bare path, which is
   * exactly what the handler did — so the query string being discarded had a
   * green test sitting over it. Forwarding is the requirement now (FR-208), and
   * the bare-path case survives as the one below it: no parameters in, no
   * parameters out.
   */
  it("forwards the paging and search the picker asked for", async () => {
    await GET(req("?page=2&limit=10&query=jak"));

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/options?page=2&limit=10&query=jak",
    );
  });

  /**
   * `limit` DECIDES PAGE-OR-CATALOGUE, and that decision is the API's.
   *
   * A filter rendering into a plain select sends none and must keep receiving
   * every event — a truncated list there is a filter that quietly lies. So this
   * handler must not invent a default.
   */
  it("asks for the whole catalogue when the caller sends no parameters", async () => {
    await GET(req());

    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/options");
  });

  it("returns what the API served", async () => {
    const response = await GET(req());
    expect(await response.json()).toEqual([
      { id: "e1", name: "MANJO Jakarta" },
    ]);
  });
});
