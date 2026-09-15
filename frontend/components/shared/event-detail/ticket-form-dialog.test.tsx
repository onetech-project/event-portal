import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
const saveTicketType = mock(async () => ({ status: "success" }) as never);
mock.module("@/services/ticket/save-ticket-type", () => ({ saveTicketType }));
mock.module("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { TicketFormDialog } = await import("./ticket-form-dialog");

afterEach(cleanup);

const event = {
  id: "e1",
  name: "Jazz Fest",
  start_date: "2026-09-20T00:00:00Z",
  end_date: "2026-09-30T00:00:00Z",
} as never;

const ticketType = {
  id: "tt-1",
  event_id: "e1",
  name: "Regular",
  description: "Front rows",
  price: "150000.00",
  quota: 10,
  is_visible: true,
  sales_start: "2026-09-01T00:00:00Z",
  sales_end: "2026-09-19T00:00:00Z",
  event_start: "2026-09-20T00:00:00Z",
  event_end: "2026-09-30T00:00:00Z",
  sold_by_status: [{ status: "PAID", units: 40, holds_inventory: true }],
} as never;

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * ONE COMPONENT, TWO MODES, DECIDED BY THE RECORD (SC-032).
 *
 * Both renders below come from the SAME import. A second component that happened
 * to look alike would satisfy a screenshot and fail this file, which is the
 * whole reason the criterion is written that way.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("TicketFormDialog", () => {
  it("creates when given no record", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        open
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("Create ticket")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });

  it("edits when given one, prefilled", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("Edit Regular")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Regular");
    expect(screen.getByLabelText("Quota")).toHaveValue(10);
  });

  /**
   * FR-246: fields and nothing else. The sold breakdown is gone — asserted as an
   * ABSENCE, because the failure this catches is someone putting it back and
   * quietly re-adding the very text the drawing removed.
   */
  it("shows no sold breakdown and no remaining-versus-sold figure", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    expect(screen.queryByText(/holds quota/i)).toBeNull();
    expect(screen.queryByText(/returned/i)).toBeNull();
    expect(screen.queryByText(/40/)).toBeNull();
  });

  /**
   * The quota field says "Quota" while writing what remains — the accepted
   * exposure of the clarification of 2026-09-12. Pinned so the label is a
   * decision rather than a drift.
   */
  it("labels the quota field Quota, not Remaining Quota", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    expect(screen.getByLabelText("Quota")).toBeInTheDocument();
    expect(screen.queryByText(/sisa kuota/i)).toBeNull();
  });

  /**
   * `is_visible`. OFF is the REGISTRATION path, which is what excludes an order
   * from the revenue figures — so the label must keep saying what it does rather
   * than shortening to something that reads as visibility alone.
   */
  it("names the sell switch, and defaults it on for a new ticket", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        open
        onClose={() => {}}
      />,
    );

    // `getByRole`, not `getByLabelText`: the switch carries an `aria-label` AND
    // sits inside a <label> whose visible text says the same thing, so a text
    // query matches two elements. The role names the control itself.
    // Queried by the role ATTRIBUTE and asserted on `aria-label`/`aria-checked`
    // — which together ARE the accessible name and state. `getByRole("switch",
    // { name })` does not resolve this control under happy-dom even though both
    // attributes are present and correct; asserting the attributes says the same
    // thing without depending on the library's name resolution inside a portal.
    const sell = document.querySelector('[role="switch"]');
    expect(sell).not.toBeNull();
    expect(sell?.getAttribute("aria-label")).toBe("Sell Tickets");
    expect(sell?.getAttribute("aria-checked")).toBe("true");
  });

  it("offers both ranges as single controls", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        open
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("Sales Start - End")).toBeInTheDocument();
    expect(screen.getByText("Event Start - End")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        open={false}
        onClose={() => {}}
      />,
    );

    expect(container.textContent).toBe("");
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A FREE ITEM OPENS AT 0,00, NOT BLANK (FR-246, FR-249).
   *
   * Free registration is shipped and its ticket type is priced `0.00`. The
   * till's formatter strips every leading zero so an operator can clear a
   * mis-key, which renders `0.00` as an EMPTY box — and an empty price is then
   * refused on save, so the item could not be edited at all until someone
   * invented a price for it. `formatPriceEntry` is what makes zero expressible.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("opens a FREE ticket at 0,00 rather than an empty box", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        ticketType={{ ...(ticketType as object), price: "0.00" } as never}
        open
        onClose={() => {}}
      />,
    );

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "0,00",
    );
  });

  it("shows an existing price with id-ID grouping", () => {
    render(
      <TicketFormDialog
        event={event}
        workspace="super-admin"
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "150.000,00",
    );
  });
});
