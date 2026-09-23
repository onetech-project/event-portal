import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());
const replace = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace, refresh: vi.fn() }),
  // The rest of the module's surface, so nothing the tree reaches for is a
  // module that will not load. The address carries `?page=3&query=ada` to
  // prove the switch does not carry them along.
  usePathname: () => "/super-admin/leaderboard/e1",
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams("page=3&query=ada"),
}));

const { LeaderboardEventPicker } = await import("./leaderboard-event-picker");

/**
 * The NETWORK is stubbed rather than the options hook, as `event-combobox`'s own
 * test does: which rows the picker offers is decided by what the endpoint
 * returns, and a mocked hook would replace that with an assumption.
 */
const EVENTS = [
  { id: "e1", name: "Alpha Fest" },
  { id: "e2", name: "Beta Expo" },
  { id: "e3", name: "Draft Show" },
];
const original = globalThis.fetch;

beforeEach(() => {
  push.mockReset();
  replace.mockReset();
  globalThis.fetch = (() =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(EVENTS),
    })) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderPicker(props: { eventId?: string; eventName?: string }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LeaderboardEventPicker {...props} />
    </QueryClientProvider>,
  );
}

const openIt = () => userEvent.click(screen.getByRole("button"));

describe("LeaderboardEventPicker", () => {
  /**
   * The requirement this component exists for: a leaderboard is ALWAYS one
   * event's. A row that cleared the choice would ask for a ranking across
   * events, which adds up points that were never comparable.
   */
  it("offers no All events row", async () => {
    renderPicker({ eventId: "e1", eventName: "Alpha Fest" });
    await openIt();
    // Anchored on a row that appears ONLY in the list: the chosen event's name
    // is also the trigger's label.
    await screen.findByText("Beta Expo");

    expect(screen.queryByRole("button", { name: /all events/i })).toBeNull();
    expect(screen.queryByText(/all events/i)).toBeNull();
  });

  it("names the event on screen before it is ever opened", () => {
    // Lazy: nothing is fetched until opened, so the page resolves the name.
    renderPicker({ eventId: "e1", eventName: "Alpha Fest" });

    expect(screen.getByRole("button")).toHaveTextContent("Alpha Fest");
  });

  it("asks for a choice when no event is on screen", () => {
    // The index page when nothing is published: no default was chosen for the
    // operator, so the control must not look as if one had been.
    renderPicker({});

    expect(screen.getByRole("button")).toHaveTextContent("Choose an event");
  });

  /**
   * The event is the PATH's `[id]`, which is what the reset, both dialogs and
   * the stream read. And `page`/`query` are dropped: they described the
   * previous event's ranking.
   */
  it("moves to the chosen event's board by path, leaving page and search behind", async () => {
    renderPicker({ eventId: "e1", eventName: "Alpha Fest" });
    await openIt();
    await userEvent.click(await screen.findByText("Beta Expo"));

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/super-admin/leaderboard/e2"),
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not navigate to the event already on screen", async () => {
    // A push to the same address adds a history entry Back has to step through.
    renderPicker({ eventId: "e1", eventName: "Alpha Fest" });
    await openIt();
    await screen.findByText("Beta Expo");
    const rows = await screen.findAllByText("Alpha Fest");
    // The last match is the row in the list; the first is the trigger.
    await userEvent.click(rows[rows.length - 1]!);

    expect(push).not.toHaveBeenCalled();
  });
});
