import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const redirected = vi.hoisted(() => vi.fn());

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
  // THROWS, as the framework's does. A recording-only mock would let the page
  // render on past the redirect, and the test would pass against a page that
  // drew an empty state AND navigated away.
  redirect: (to: string) => {
    redirected(to);
    throw new Error(`NEXT_REDIRECT;replace;${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

// The picker is a client island with its own test. Here it only has to be
// VISIBLE, and to say whether anything was chosen for the operator.
vi.mock(
  "@/components/super-admin/leaderboard/leaderboard-event-picker",
  () => ({
    LeaderboardEventPicker: ({ eventId }: { eventId?: string }) => (
      <div data-testid="event-picker" data-chosen={eventId ?? ""} />
    ),
  }),
);

const { default: SuperAdminLeaderboardIndexPage } = await import("./page");

const PUBLISHED = "/super-admin/events?status=PUBLISHED&page=1&limit=1";
const OPTIONS = "/super-admin/events/options?page=1&limit=1";

/** Answers the two reads this page makes, by path. */
function answer(reads: { published: unknown; options?: unknown }) {
  adminFetch.mockImplementation(async (path: string) => {
    if (path === PUBLISHED) return reads.published;
    if (path === OPTIONS) return reads.options;
    throw new Error(`unexpected read: ${path}`);
  });
}

const page = (items: { id: string }[]) => ({
  items,
  page: 1,
  limit: 1,
  total: items.length,
  total_pages: items.length,
});

beforeEach(() => {
  adminFetch.mockReset();
  redirected.mockReset();
});
afterEach(cleanup);

describe("the Super Admin's leaderboard, before an event is chosen", () => {
  /**
   * The DEFAULT: the published event that starts last. The events list is
   * already ordered by start date, newest first, so the page asks it for ONE
   * published row — and a draft, however recent, is never the default.
   */
  it("opens the newest published event's board", async () => {
    answer({ published: page([{ id: "e-newest" }]) });

    await expect(SuperAdminLeaderboardIndexPage()).rejects.toThrow(
      /NEXT_REDIRECT/,
    );

    expect(redirected).toHaveBeenCalledWith(
      "/super-admin/leaderboard/e-newest",
    );
    expect(adminFetch).toHaveBeenCalledWith(PUBLISHED);
    // Settled by the first read; the catalogue is not consulted.
    expect(adminFetch).not.toHaveBeenCalledWith(OPTIONS);
  });

  it("says there are no events when there are none", async () => {
    answer({ published: page([]), options: [] });

    render(await SuperAdminLeaderboardIndexPage());

    expect(screen.getByText("No events yet")).toBeInTheDocument();
    expect(redirected).not.toHaveBeenCalled();
    // Nothing to pick, and nothing to set a duration on or open.
    expect(screen.queryByTestId("event-picker")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /set event time/i }),
    ).toBeNull();
    expect(screen.queryByText(/open leaderboard/i)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  /**
   * Decided 2026-09-23: events exist but none is published, so NO default is
   * chosen. Falling back to a draft would open a board nobody can be on yet,
   * which reads as broken; the operator picks one instead.
   */
  it("asks for a choice when events exist but none is published", async () => {
    answer({
      published: page([]),
      options: [{ id: "e-draft", name: "Draft Show" }],
    });

    render(await SuperAdminLeaderboardIndexPage());

    expect(redirected).not.toHaveBeenCalled();
    const picker = screen.getByTestId("event-picker");
    expect(picker).toHaveAttribute("data-chosen", "");
    expect(
      screen.getByText("Choose an event to see its leaderboard"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No events yet")).toBeNull();
  });

  /**
   * A failed read THROWS into the console's error boundary. Degrading it to
   * "no published event" would fall through to "No events yet" — telling an
   * operator their events are gone because the API blinked.
   */
  it("does not report no events when the read failed", async () => {
    adminFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        503,
        actualLibServerApi.API_CODES.internal,
        "Unavailable.",
      ),
    );

    await expect(SuperAdminLeaderboardIndexPage()).rejects.toThrow(
      "Unavailable.",
    );
    expect(redirected).not.toHaveBeenCalled();
  });
});
