import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

let ticketTypes: TicketTypeAdminView[] = [];

// `DataTable` reads the address for its sort and page state, so the app router
// has to exist before it renders — and the workspace is read from that address
// too, not handed down as a prop, so the path this table is displayed at is
// what picks the API route it reads through.
const pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/admin/useAdminEventTicketTypes", () => ({
  useAdminEventTicketTypes: () => ({ data: ticketTypes }),
}));

const { TicketTypesTable } = await import("./ticket-types-table");

afterEach(() => {
  cleanup();
  ticketTypes = [];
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

function table(props: Record<string, unknown> = {}) {
  render(
    <TicketTypesTable
      eventId="e1"
      eventSlug="jazz-fest"
      onEdit={() => {}}
      onDelete={() => {}}
      {...props}
    />,
  );
}

/**
 * The ticket-type table (spec 027 FR-256), split out of the merged inventory
 * table. It carries no `Type` column — a table of one kind does not need one.
 */
describe("TicketTypesTable", () => {
  it("shows both date windows without anything being opened", () => {
    ticketTypes = [ticketType()];
    table();

    expect(screen.getByText("On sale")).toBeInTheDocument();
    expect(screen.getByText("Admits")).toBeInTheDocument();
  });

  it("carries no Type column", () => {
    ticketTypes = [ticketType()];
    table();

    expect(screen.queryByText("Type")).toBeNull();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE COLUMNS COME FROM THE DATA, IN THIS TABLE TOO (FR-243, FR-256).
   *
   * Asserted in BOTH split tables on purpose: splitting one component into two
   * duplicates the code around this rule, and a hard-coded list creeping back
   * into one copy is the likeliest way it gets lost.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("renders a column for a status it has never heard of", () => {
    ticketTypes = [
      ticketType({
        sold_by_status: [
          { status: "PAID", units: 4, holds_inventory: true },
          { status: "REFUNDED", units: 2, holds_inventory: false },
        ],
      }),
    ];
    table();

    expect(screen.getByText("REFUNDED")).toBeInTheDocument();
  });

  /** `Available` stays the only figure labelled as remaining (spec 025 FR-007). */
  it("presents no sum of the status columns", () => {
    ticketTypes = [ticketType()];
    table();

    expect(screen.queryByText(/^total/i)).toBeNull();
    expect(screen.getByText("Available")).toBeInTheDocument();
  });

  it("filters by name over the whole set", () => {
    // The endpoint is unpaged, so a client-side filter IS a filter over the
    // table rather than over one page of it.
    ticketTypes = [ticketType(), ticketType({ id: "tt-2", name: "VIP" })];
    table({ search: "vip" });

    expect(screen.getByText("VIP")).toBeInTheDocument();
    expect(screen.queryByText("Regular")).toBeNull();
  });

  it("filters by whether the type is offered", () => {
    ticketTypes = [
      ticketType(),
      ticketType({ id: "tt-2", name: "Invite", is_visible: false }),
    ];
    table({ offered: "no" });

    expect(screen.getByText("Invite")).toBeInTheDocument();
    expect(screen.queryByText("Regular")).toBeNull();
  });

  /**
   * ICONS NAMING THEIR ROW (FR-257). A column of identical "Edit" controls
   * announces nothing, and the name is an `aria-label` rather than a hidden
   * span so the row's name does not appear in the DOM twice.
   */
  /**
   * The two icon buttons became ONE menu (FR-257), because this row gained a
   * third action and a third icon in the narrowest column is where a row of
   * controls stops being scannable. The trigger still NAMES ITS ROW.
   */
  it("offers edit and delete inside a menu named for its row", async () => {
    ticketTypes = [ticketType()];
    const onEdit = vi.fn(() => {});
    const onDelete = vi.fn(() => {});
    table({ onEdit, onDelete });

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Regular" }),
    );

    fireEvent.click(await screen.findByRole("menuitem", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Regular" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    expect(onDelete).toHaveBeenCalled();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * COPY LINK FOLLOWS `is_visible === false`, AND THE PURCHASABLE HALF IS THE
   * ONE THAT MATTERS.
   *
   * VISIBLE MEANS PURCHASABLE here, and the registration URL refuses a
   * purchasable type — so the literal reading of "show it for visible tickets"
   * would copy a dead link every time, and FR-012 makes that refusal
   * indistinguishable from "no such ticket".
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("offers Copy link on a REGISTRATION-ONLY ticket", async () => {
    ticketTypes = [ticketType({ is_visible: false })];
    table();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Regular" }),
    );

    expect(
      await screen.findByRole("menuitem", { name: /Copy link/ }),
    ).toBeDefined();
  });

  it("offers NO Copy link on a purchasable ticket", async () => {
    ticketTypes = [ticketType({ is_visible: true })];
    table();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Regular" }),
    );
    await screen.findByRole("menuitem", { name: /Edit/ });

    expect(
      screen.queryAllByRole("menuitem", { name: /Copy link/ }).length,
    ).toBe(0);
  });

  it("copies the full registration URL", async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          written.push(value);
        },
      },
    });
    ticketTypes = [ticketType({ is_visible: false })];
    table();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Regular" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy link/ }));

    await waitFor(() => expect(written.length).toBe(1));
    expect(written[0]).toBe(
      `${window.location.origin}/events/jazz-fest/register/tt-1`,
    );
  });

  /**
   * The header says "Visible" while the flag means PURCHASABLE — a deliberate
   * trade recorded on 2026-09-12. Each icon still carries text, because a cell
   * holding only a glyph announces nothing.
   */
  it("marks visibility with an icon that announces itself", () => {
    ticketTypes = [ticketType({ is_visible: false })];
    table();

    expect(screen.getByText("Not visible")).toBeDefined();
  });
});
