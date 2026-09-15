import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { EventAdminView } from "@/types/event/event";

let events: Page<EventAdminView> | undefined;

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => "/super-admin/events",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/hooks/admin/useAdminEvents", () => ({
  useAdminEvents: () => ({ data: events }),
}));

const { EventTable } = await import("./event-table");

afterEach(cleanup);

function event(over: Partial<EventAdminView> = {}): EventAdminView {
  return {
    id: "e-1",
    name: "Jazz Fest",
    slug: "jazz-fest",
    description: null,
    venue: "The Hall",
    address: "1 Road",
    start_date: "2026-09-20T10:00:00Z",
    end_date: "2026-09-21T10:00:00Z",
    banner_url: null,
    status: "PUBLISHED",
    scale: null,
    brand_primary_color: null,
    created_at: null,
    updated_at: null,
    ...over,
  };
}

function page(items: EventAdminView[]): Page<EventAdminView> {
  return { items, page: 1, limit: 20, total: items.length, total_pages: 1 };
}

describe("EventTable", () => {
  /**
   * NOT "Quota". `ticket_types.quota` is what REMAINS — the live counter
   * checkout decrements — and a column headed "Quota" showing it will be read
   * as an allocation by everyone who sees it (spec 027 FR-232).
   */
  it("heads the quantity column as remaining, never as quota", () => {
    events = page([event()]);
    render(<EventTable query="" quotas={{ "e-1": 42 }} />);

    expect(screen.getByText("Remaining")).toBeInTheDocument();
    expect(screen.queryByText("Quota")).toBeNull();
    expect(screen.getByText("42")).toBeInTheDocument();
  });

  /**
   * Absent is NOT zero. An event missing from the map has no ticket types at
   * all, which is a different state from one that has sold out — and the two
   * call for different actions.
   */
  it("says an event has no tickets rather than showing zero", () => {
    events = page([event()]);
    render(<EventTable query="" quotas={{}} />);

    expect(screen.getByText("No tickets")).toBeInTheDocument();
    expect(screen.queryByText("0")).toBeNull();
  });

  /**
   * TWO DESTINATIONS SHARE EACH ROW and must be tellable apart before clicking
   * (FR-232): Manage goes to the console, the other to the event's public page.
   */
  it("separates the console link from the public page link", () => {
    events = page([event()]);
    render(<EventTable query="" quotas={{ "e-1": 1 }} />);

    const row = screen.getByText("Jazz Fest").closest("tr")!;
    const hrefs = Array.from(row.querySelectorAll("a")).map((a) =>
      a.getAttribute("href"),
    );

    // The console detail, and the event as a BUYER sees it.
    expect(hrefs).toContain("/super-admin/events/e-1");
    expect(hrefs).toContain("/event/jazz-fest");

    // The public one opens away from the console and is labelled for screen
    // readers, since its control is an icon.
    const publicLink = row.querySelector('a[href="/event/jazz-fest"]')!;
    expect(publicLink.getAttribute("target")).toBe("_blank");
    expect(within(row).getByLabelText(/public page/i)).toBeInTheDocument();
  });

  it("names the event's stored status", () => {
    events = page([event({ status: "DRAFT" })]);
    render(<EventTable query="" quotas={{ "e-1": 1 }} />);
    expect(screen.getByText("DRAFT")).toBeInTheDocument();
  });
});
