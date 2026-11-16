import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EventGrid } from "./event-grid";
import { queryKeys } from "@/lib/query-key";
import type { EventSummary } from "@/types/event/event";

const EVENTS: EventSummary[] = [
  {
    id: "11111111-1111-1111-1111-111111111111",
    name: "Manjo Jakarta 2026",
    slug: "manjo-2026",
    venue: "JIExpo",
    address: "Kemayoran",
    start_date: "2026-08-20T12:00:00Z",
    end_date: "2026-08-21T12:00:00Z",
    banner_url: "https://cdn.example.com/banner.png",
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    name: "Rock Fest",
    slug: "rock-fest",
    venue: "GBK",
    address: "Senayan",
    start_date: "2026-09-01T12:00:00Z",
    end_date: "2026-09-01T20:00:00Z",
    banner_url: null,
  },
];

/**
 * The events arrive through the query cache the server dehydrated into the page
 * (frontend-architecture-refactor FR-005r), not as a prop. Seeding the client here is the unit-test
 * equivalent of that hydration — which is also why there is no loading state to
 * assert: a hydrated query is resolved before its first render.
 */
function renderGrid(events: EventSummary[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(queryKeys.events, events);

  return render(
    <QueryClientProvider client={client}>
      <EventGrid />
    </QueryClientProvider>,
  );
}

describe("EventGrid", () => {
  it("renders every published event as a card linking to its detail page", () => {
    renderGrid(EVENTS);

    expect(screen.getByText("Manjo Jakarta 2026")).toBeTruthy();
    expect(screen.getByText("Rock Fest")).toBeTruthy();
    expect(screen.getByText("JIExpo")).toBeTruthy();

    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/events/manjo-2026",
      "/events/rock-fest",
    ]);
  });

  it("says so when nothing is on sale", () => {
    renderGrid([]);

    expect(screen.getByText(/no events are on sale/i)).toBeTruthy();
  });
});
