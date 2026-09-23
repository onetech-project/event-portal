import { cleanup, render, screen } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import type { Leaderboard } from "@/types/points/admin";

const { ApiError, API_CODES } = actualLibServerApi;

const adminFetch = vi.hoisted(() => vi.fn());
const notFoundRaised = vi.hoisted(() => vi.fn());
const viewProps = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

// `connection()` marks the route dynamic in a real request and has no request
// to consult here.
vi.mock("next/server", () => ({ connection: async () => {} }));

vi.mock("next/navigation", () => ({
  // THROWS, as the framework's does: a recording-only mock would let the page
  // render a board for an event that does not exist.
  notFound: () => {
    notFoundRaised();
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT;replace;${to}`);
  },
}));

/*
  The SCREEN is the Admin's `LeaderboardView`, tested in its own file. What this
  page owns is what it hands that screen — which event, in which status, with
  which picker — so the view is replaced by a recorder that still renders the
  picker slot it was given.
*/
vi.mock("@/components/admin/leaderboard/leaderboard-view", () => ({
  LeaderboardView: (props: { picker?: ReactNode }) => {
    viewProps(props);
    return <div data-testid="leaderboard-view">{props.picker}</div>;
  },
}));

vi.mock(
  "@/components/super-admin/leaderboard/leaderboard-event-picker",
  () => ({
    LeaderboardEventPicker: ({
      eventId,
      eventName,
    }: {
      eventId?: string;
      eventName?: string;
    }) => (
      <div
        data-testid="event-picker"
        data-chosen={eventId ?? ""}
        data-label={eventName ?? ""}
      />
    ),
  }),
);

const { default: SuperAdminLeaderboardPage } = await import("./page");

const EVENT = {
  id: "e-1",
  name: "Alpha Fest",
  slug: "alpha-fest",
  start_date: "2026-10-01T00:00:00+07:00",
  end_date: "2026-10-03T23:59:00+07:00",
  status: "PUBLISHED" as const,
};

const BOARD: Leaderboard = {
  podium: [],
  standings: [],
  page: 1,
  limit: 10,
  total: 0,
  total_pages: 0,
  from: null,
  to: null,
};

/** Answers the event read and the ranking read, by path. */
function answer({
  event = EVENT as unknown,
  board = BOARD as unknown,
}: { event?: unknown; board?: unknown } = {}) {
  adminFetch.mockImplementation(async (path: string) => {
    const answer = path.includes("/leaderboard") ? board : event;
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

function open(
  id = "e-1",
  query: Record<string, string | string[] | undefined> = {},
) {
  return SuperAdminLeaderboardPage({
    params: Promise.resolve({ id }),
    searchParams: Promise.resolve(query),
  });
}

beforeEach(() => {
  adminFetch.mockReset();
  notFoundRaised.mockReset();
  viewProps.mockReset();
});
afterEach(cleanup);

describe("one event's leaderboard, for a Super Admin", () => {
  it("reads the event and its ranking by the id in the address", async () => {
    answer();

    render(await open("e-1"));

    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/e-1");
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e-1/leaderboard?page=1&limit=10",
    );
    expect(screen.getByTestId("leaderboard-view")).toBeInTheDocument();
  });

  /** The Admin page's parameter handling: the address IS the query. */
  it("passes page, size and search from the address to the ranking read", async () => {
    answer();

    render(await open("e-1", { page: ["2", "9"], limit: "20", query: "ada" }));

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/events/e-1/leaderboard?page=2&limit=20&query=ada",
    );
    expect(viewProps.mock.calls[0]?.[0]).toMatchObject({ query: "ada" });
  });

  it("escapes the id rather than letting it reshape the API path", async () => {
    answer();

    await open("a/../b");

    expect(adminFetch).toHaveBeenCalledWith("/super-admin/events/a%2F..%2Fb");
  });

  it("hands the view the event's id, dates, slug and status", async () => {
    answer();

    render(await open("e-1"));

    expect(viewProps.mock.calls[0]?.[0]).toMatchObject({
      leaderboard: BOARD,
      eventId: "e-1",
      eventStart: EVENT.start_date,
      eventEnd: EVENT.end_date,
      eventSlug: "alpha-fest",
      eventStatus: "PUBLISHED",
    });
  });

  it("puts the picker on the event on screen, named", async () => {
    answer();

    render(await open("e-1"));

    const picker = screen.getByTestId("event-picker");
    expect(picker).toHaveAttribute("data-chosen", "e-1");
    expect(picker).toHaveAttribute("data-label", "Alpha Fest");
  });

  /** Any status is served: a duration is often set before an event opens. */
  it("serves a draft event's board", async () => {
    answer({ event: { ...EVENT, status: "DRAFT" } });

    render(await open("e-1"));

    expect(notFoundRaised).not.toHaveBeenCalled();
    expect(viewProps.mock.calls[0]?.[0]).toMatchObject({
      eventStatus: "DRAFT",
    });
  });

  it("is the console's 404 for an event that does not exist", async () => {
    answer({
      event: new ApiError(404, API_CODES.notFound, "Event not found."),
      board: new ApiError(404, API_CODES.notFound, "Event not found."),
    });

    await expect(open("e-gone")).rejects.toThrow(/NEXT_NOT_FOUND/);
    expect(notFoundRaised).toHaveBeenCalled();
    expect(viewProps).not.toHaveBeenCalled();
  });

  /**
   * A MALFORMED id is refused by the event read as a 400 validation error, not a
   * 404. It still names nothing, and an error boundary would offer a retry that
   * cannot work.
   */
  it("is the console's 404 for a malformed id", async () => {
    answer({
      event: new ApiError(400, API_CODES.validation, "Invalid id."),
      board: new ApiError(404, API_CODES.notFound, "Event not found."),
    });

    await expect(open("not-a-uuid")).rejects.toThrow(/NEXT_NOT_FOUND/);
    expect(notFoundRaised).toHaveBeenCalled();
  });

  it("is the 404 on the event read's 400 alone", async () => {
    // Whichever read answers first, the malformed id is enough on its own.
    answer({
      event: new ApiError(400, API_CODES.validation, "Invalid id."),
    });

    await expect(open("not-a-uuid")).rejects.toThrow(/NEXT_NOT_FOUND/);
  });

  it("is the 404 on the ranking read's 404 alone", async () => {
    answer({
      board: new ApiError(404, API_CODES.notFound, "Event not found."),
    });

    await expect(open("e-gone")).rejects.toThrow(/NEXT_NOT_FOUND/);
  });

  /**
   * The event read DEGRADES, as the Admin page's does: the ranking is what the
   * page is for, and it loaded. The picker falls back to its own label and
   * there is no public link to offer.
   */
  it("still shows the board when only the event read failed", async () => {
    answer({
      event: new ApiError(503, API_CODES.internal, "Unavailable."),
    });

    render(await open("e-1"));

    expect(notFoundRaised).not.toHaveBeenCalled();
    expect(viewProps.mock.calls[0]?.[0]).toMatchObject({
      eventId: "e-1",
      eventSlug: undefined,
      eventStatus: undefined,
    });
    expect(screen.getByTestId("event-picker")).toHaveAttribute(
      "data-label",
      "",
    );
  });

  it("throws into the error boundary when the ranking read fails", async () => {
    // There is no screen without the ranking — as on the Admin's page.
    answer({
      board: new ApiError(503, API_CODES.internal, "Unavailable."),
    });

    await expect(open("e-1")).rejects.toThrow("Unavailable.");
    expect(notFoundRaised).not.toHaveBeenCalled();
  });
});
