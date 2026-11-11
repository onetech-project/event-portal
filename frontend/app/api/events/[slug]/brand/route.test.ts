import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const apiFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    apiFetch: (...args: unknown[]) => apiFetch(...args),
  };
});

const { GET } = await import("./route");

const request = { signal: new AbortController().signal } as never;

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

/**
 * The guest chrome's brand read (spec 031 FR-008a).
 *
 * This route exists because the header resolves its event in the BROWSER, and
 * Principle X forbids the browser addressing the ticketing API. It is the
 * server hop that makes that legal.
 *
 * Note this file is NOT on `untested-baseline.json` even though its sibling
 * `../social/route.ts` is. That baseline may shrink and must not grow, so a new
 * route carries its own test.
 */
beforeEach(() => {
  apiFetch.mockReset();
});

describe("GET /api/events/[slug]/brand", () => {
  it("returns the event's name and logo, and nothing else", async () => {
    apiFetch.mockResolvedValue({
      id: "e-1",
      name: "MANJO 2026",
      slug: "manjo-2026",
      logo_url: "https://cdn.example/l.png",
      description: "a whole event payload",
    });

    const res = await GET(request, params("manjo-2026"));

    expect(res.status).toBe(200);
    // Exactly the two fields — the detail read carries far more, and widening
    // this response would put event content on a surface that only draws a mark.
    await expect(res.json()).resolves.toEqual({
      name: "MANJO 2026",
      logo_url: "https://cdn.example/l.png",
    });
  });

  // FR-007's input. An event with no logo is ordinary, so this is a 200.
  it("answers 200 with a null logo for an event that has none", async () => {
    apiFetch.mockResolvedValue({ name: "MANJO 2026", logo_url: null });

    const res = await GET(request, params("manjo-2026"));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      name: "MANJO 2026",
      logo_url: null,
    });
  });

  // An older API that does not carry the field yet must not produce `undefined`,
  // which would serialise the key away and break the consumer's null check.
  it("normalises a missing field to null", async () => {
    apiFetch.mockResolvedValue({ name: "MANJO 2026" });

    const res = await GET(request, params("manjo-2026"));

    await expect(res.json()).resolves.toEqual({
      name: "MANJO 2026",
      logo_url: null,
    });
  });

  it("must not outlive an organiser's upload", async () => {
    apiFetch.mockResolvedValue({ name: "MANJO 2026", logo_url: null });

    const res = await GET(request, params("manjo-2026"));

    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("passes the slug through encoded", async () => {
    apiFetch.mockResolvedValue({ name: "x", logo_url: null });

    await GET(request, params("a b"));

    expect(String(apiFetch.mock.calls[0]?.[0])).toBe("/event/a%20b");
  });

  it("carries the API's status for an unknown event", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(404, API_CODES.notFound, "Event not found."),
    );

    const res = await GET(request, params("nope"));

    expect(res.status).toBe(404);
  });

  // A status of 0 means the API was never reached — a gateway failure, not a
  // client one, so it must not be echoed back as 0.
  it("reports an unreachable API as 502", async () => {
    apiFetch.mockRejectedValue(
      new ApiError(0, API_CODES.internal, "unreachable"),
    );

    const res = await GET(request, params("manjo-2026"));

    expect(res.status).toBe(502);
  });

  it("reports anything else as 500 without leaking it", async () => {
    apiFetch.mockRejectedValue(
      new Error("connection string: postgres://secret"),
    );

    const res = await GET(request, params("manjo-2026"));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      code: expect.any(Number),
      message: "Something went wrong.",
    });
  });
});
