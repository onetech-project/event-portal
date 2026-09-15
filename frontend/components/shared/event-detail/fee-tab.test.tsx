import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
}));

import { FeeTab } from "./fee-tab";

afterEach(cleanup);

function fee(over: Partial<FeeAdminView> = {}): FeeAdminView {
  return {
    id: "fee-1",
    name: "Service fee",
    fee_type: "PERCENT",
    value: "5.00",
    position: 1,
    is_active: true,
    scope: "EVENT",
    event_id: "event-1",
    editable: true,
    created_at: null,
    updated_at: null,
    ...over,
  };
}

function page(items: FeeAdminView[]): Page<FeeAdminView> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: 1,
  };
}

const SURFACE = { workspace: "admin" } as const;

/**
 * The Fee tab lists two kinds of row in one table and must keep them
 * distinguishable — one of them cannot be edited here and applies to every
 * event in the product.
 */
describe("FeeTab", () => {
  it("offers no edit or delete control on a platform fee", () => {
    render(
      <FeeTab
        fees={page([
          fee({
            id: "g1",
            name: "PPN",
            scope: "GLOBAL",
            event_id: null,
            editable: false,
          }),
        ])}
        surface={SURFACE}
        onEdit={() => {}}
      />,
    );

    const row = screen.getByText("PPN").closest("tr")!;
    expect(within(row).queryByRole("button", { name: /edit/i })).toBeNull();
    expect(within(row).queryByRole("button", { name: /delete/i })).toBeNull();
    expect(within(row).getByText(/managed platform-wide/i)).toBeInTheDocument();
  });

  it("offers both controls on the event's own fee", () => {
    render(<FeeTab fees={page([fee()])} surface={SURFACE} onEdit={() => {}} />);

    const row = screen.getByText("Service fee").closest("tr")!;
    expect(
      within(row).getByRole("button", { name: /edit/i }),
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: /delete/i }),
    ).toBeInTheDocument();
  });

  /**
   * Read from `editable`, never from the viewer's role. A Super Admin looking
   * at an event's Fee tab sees the platform rows exactly as an Admin does,
   * because editing one here would reprice every other event.
   */
  it("hides the controls on a platform fee whatever the surface", () => {
    render(
      <FeeTab
        fees={page([
          fee({
            id: "g1",
            name: "PPN",
            scope: "GLOBAL",
            event_id: null,
            editable: false,
          }),
        ])}
        surface={{ workspace: "super-admin", eventId: "event-1" }}
        onEdit={() => {}}
      />,
    );

    const row = screen.getByText("PPN").closest("tr")!;
    expect(within(row).queryByRole("button", { name: /edit/i })).toBeNull();
  });

  it("marks which fees a row applies to", () => {
    render(
      <FeeTab
        fees={page([
          fee({
            id: "g1",
            name: "PPN",
            scope: "GLOBAL",
            event_id: null,
            editable: false,
          }),
          fee(),
        ])}
        surface={SURFACE}
        onEdit={() => {}}
      />,
    );

    expect(
      within(screen.getByText("PPN").closest("tr")!).getByText("Platform"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Service fee").closest("tr")!).getByText(
        "This event",
      ),
    ).toBeInTheDocument();
  });

  /**
   * AN EMPTY EVENT-FEE LIST IS A PRICED STATE, NOT A MISCONFIGURATION
   * (FR-228). A free or invitation-only event legitimately has one, and the
   * platform fees still apply — so the copy must not read as "not set up yet",
   * which would invite someone to "fix" a correct configuration.
   */
  it("explains an event that adds no fees of its own", () => {
    render(
      <FeeTab
        fees={page([
          fee({
            id: "g1",
            name: "PPN",
            scope: "GLOBAL",
            event_id: null,
            editable: false,
          }),
        ])}
        surface={SURFACE}
        onEdit={() => {}}
      />,
    );

    expect(screen.getByText(/adds no fees of its own/i)).toBeInTheDocument();
  });

  it("does not claim that when the event has its own fee", () => {
    render(<FeeTab fees={page([fee()])} surface={SURFACE} onEdit={() => {}} />);

    expect(screen.queryByText(/adds no fees of its own/i)).toBeNull();
  });
});
