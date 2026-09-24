import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

let ticketTypes: TicketTypeAdminView[] = [];

// Mutable: the workspace is read from the ADDRESS, not handed down as a prop.
let pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/admin/useAdminEventTicketTypes", () => ({
  useAdminEventTicketTypes: () => ({ data: ticketTypes }),
}));
vi.mock("@/components/shared/event-detail/ticket-form-dialog", () => ({
  TicketFormDialog: ({ open }: { open: boolean }) =>
    open ? <div>ticket form</div> : null,
}));
const deleteTicketType = vi.fn(async () => ({ status: "success" }) as never);
vi.mock("@/services/ticket/save-ticket-type", () => ({ deleteTicketType }));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { TicketsPanel } = await import("./tickets-panel");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});

afterEach(() => {
  cleanup();
  ticketTypes = [];
  deleteTicketType.mockClear();
  pathname = "/super-admin/events/e1";
});

function ticketType(over: Partial<TicketTypeAdminView> = {}) {
  return {
    id: "tt-1",
    event_id: "e1",
    name: "Regular",
    description: null,
    price: "150000.00",
    quota: 10,
    is_visible: true,
    sales_start: "2026-09-01T00:00:00Z",
    sales_end: "2026-09-19T00:00:00Z",
    event_start: "2026-09-20T00:00:00Z",
    event_end: "2026-09-30T00:00:00Z",
    sold_by_status: [{ status: "PAID", units: 4, holds_inventory: true }],
    ...over,
  } as TicketTypeAdminView;
}

function event(over: Record<string, unknown> = {}) {
  return {
    id: "e1",
    name: "Jazz Fest",
    start_date: "2026-09-20T00:00:00Z",
    end_date: "2026-09-30T00:00:00Z",
    ticket_types: [],
    ...over,
  } as never;
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * THE TWO WARNINGS BELONG TO THIS PANEL, AND BOTH HAVE BEEN LOST BEFORE.
 *
 * The stranded-ticket notice and the FR-005u-i drift notice went missing once
 * already when FR-236 deleted the card sections that rendered them — silently,
 * because the computations survived in `lib/` and everything kept compiling.
 * FR-256's split is the same shape of change, so they are pinned here.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

/**
 * Opens a row's menu and picks Delete.
 *
 * The two icon buttons became ONE menu (FR-257) when the row gained Copy link,
 * so Delete is no longer reachable without opening the menu first.
 */
async function openDelete() {
  fireEvent.click(screen.getByRole("button", { name: "Actions for Regular" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
}

describe("TicketsPanel", () => {
  it("offers a create control", () => {
    render(<TicketsPanel event={event()} />);
    expect(
      screen.getByRole("button", { name: /new ticket type/i }),
    ).toBeInTheDocument();
  });

  it("warns when a ticket type admits outside the event", () => {
    // Rescheduling WARNS rather than refusing: the save goes through and this
    // names what to fix next.
    ticketTypes = [
      ticketType({
        event_start: "2026-10-05T00:00:00Z",
        event_end: "2026-10-06T00:00:00Z",
      }),
    ];
    render(<TicketsPanel event={event()} />);

    expect(
      screen.getByText(/days the event no longer runs/i),
    ).toBeInTheDocument();
  });

  it("says nothing when every window is inside the event", () => {
    ticketTypes = [ticketType()];
    render(<TicketsPanel event={event()} />);

    expect(screen.queryByText(/days the event no longer runs/i)).toBeNull();
  });

  it("asks before deleting, naming the row", async () => {
    ticketTypes = [ticketType()];
    render(<TicketsPanel event={event()} />);

    await openDelete();

    // A REAL dialog, never `window.confirm` (FR-185).
    expect(screen.getByText(/delete this ticket type\?/i)).toBeInTheDocument();
    expect(deleteTicketType).not.toHaveBeenCalled();
  });

  /**
   * FR-019: the API's own sentence, not a generic line. It is the difference
   * between understanding you are being protected and thinking the button broke.
   */
  it("toasts the API's own refusal rather than a generic message", async () => {
    ticketTypes = [ticketType()];
    deleteTicketType.mockResolvedValueOnce({
      status: "error",
      message: "Orders reference this ticket type.",
    } as never);

    render(
      <>
        <TicketsPanel event={event()} />
        <Toaster />
      </>,
    );
    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    expect(
      await screen.findByText("Orders reference this ticket type."),
    ).toBeInTheDocument();
  });

  /**
   * FR-016b, amended 2026-09-24: a refusal that arrives as field errors is
   * still shown. A delete renders no field, so every sentence belongs in the
   * toast.
   */
  it("shows a refusal's field errors in a toast, which it has no field to put them on", async () => {
    ticketTypes = [ticketType()];
    deleteTicketType.mockResolvedValueOnce({
      status: "error",
      fieldErrors: { id: "That ticket type has already been deleted." },
    } as never);

    render(
      <>
        <TicketsPanel event={event()} />
        <Toaster />
      </>,
    );
    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    const sentence = await screen.findByText(
      "That ticket type has already been deleted.",
    );
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });

  it("passes its workspace to the delete", async () => {
    // Displayed at an Admin address, so the delete goes to the Admin API.
    pathname = "/admin/event";
    ticketTypes = [ticketType()];
    render(<TicketsPanel event={event()} />);

    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    await Promise.resolve();
    expect(deleteTicketType).toHaveBeenCalledWith("e1", "tt-1", "admin");
  });
});
