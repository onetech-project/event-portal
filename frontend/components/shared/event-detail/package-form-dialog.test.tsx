import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));
const savePackage = mock(async () => ({ status: "success" }) as never);
mock.module("@/services/ticket/save-package", () => ({ savePackage }));
mock.module("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { PackageFormDialog } = await import("./package-form-dialog");

afterEach(() => {
  cleanup();
  savePackage.mockClear();
});

// REAL UUIDs. `components[].ticketTypeId` is `z.guid()`, and a short id fails
// per-ITEM validation — which react-hook-form reports at `components.0.ticketTypeId`,
// a path nothing rendered. The form simply refused to submit, silently.
const ADULT = "0195f2a1-0000-7000-8000-00000000000a";
const CHILD = "0195f2a1-0000-7000-8000-00000000000b";
const INVITE = "0195f2a1-0000-7000-8000-00000000000r".replace("r", "c");

const event = {
  id: "e1",
  name: "Jazz Fest",
  start_date: "2026-09-20T00:00:00Z",
  end_date: "2026-09-30T00:00:00Z",
} as never;

const ticketTypes = [
  { id: ADULT, name: "Adult", quota: 20, is_visible: true },
  { id: CHILD, name: "Child", quota: 30, is_visible: true },
  // Registration-only: it can never be bought, so it can never be bundled.
  { id: INVITE, name: "Invitation", quota: 5, is_visible: false },
] as never;

const pkg = {
  id: "p1",
  event_id: "e1",
  name: "Family Pass",
  description: null,
  price: "500000.00",
  sales_start: "2026-09-01T00:00:00Z",
  sales_end: "2026-09-19T00:00:00Z",
  is_active: true,
  components: [
    { ticket_type_id: ADULT, quantity_per_unit: 2 },
    { ticket_type_id: CHILD, quantity_per_unit: 2 },
  ],
} as never;

function open(props: Record<string, unknown> = {}) {
  render(
    <PackageFormDialog
      event={event}
      ticketTypes={ticketTypes}
      workspace="super-admin"
      open
      onClose={() => {}}
      {...props}
    />,
  );
}

describe("PackageFormDialog", () => {
  it("creates when given no record", () => {
    open();

    expect(screen.getByText("Create package")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });

  it("edits when given one, prefilled", () => {
    open({ pkg });

    expect(screen.getByText("Edit Family Pass")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Family Pass");
  });

  /**
   * FR-249: a package has NEITHER of these. It admits through the ticket types
   * it contains, and its availability is derived from their remaining quota —
   * there is no column for either, so offering a field would be offering
   * something that cannot be saved.
   */
  it("offers no admission window and no quota", () => {
    open({ pkg });

    expect(screen.queryByText("Event Start - End")).toBeNull();
    expect(screen.queryByLabelText("Quota")).toBeNull();
  });

  it("offers the sales range, the tickets and the active switch", () => {
    open({ pkg });

    expect(screen.getByText("Sales Start - End")).toBeInTheDocument();
    expect(screen.getByText("Tickets")).toBeInTheDocument();

    const active = document.querySelector('[role="switch"]');
    expect(active?.getAttribute("aria-label")).toBe("Active");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * SC-034: A COMPONENT QUANTITY GREATER THAN ONE SURVIVES AN EDIT.
   *
   * `savePackage` used to send `quantity_per_unit: 1` for every component, so a
   * two-adult package could exist in the database and could not survive being
   * opened here — the loss surfacing only when the seats were consumed.
   *
   * The fixture holds 2 AND 2 on purpose: a dialog that read only the first
   * component's quantity would pass a fixture where they differed by accident.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("keeps a component quantity above one across an edit", async () => {
    open({ pkg });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // `waitFor`, not a couple of microtask ticks: react-hook-form resolves its
    // schema asynchronously, so the submit handler has not run yet when the
    // click returns.
    await waitFor(() => expect(savePackage).toHaveBeenCalled());
    const values = (
      savePackage.mock.calls as unknown as unknown[][]
    )[0]?.[2] as {
      components: { ticketTypeId: string; quantity: number }[];
    };
    expect(values.components).toEqual([
      { ticketTypeId: ADULT, quantity: 2 },
      { ticketTypeId: CHILD, quantity: 2 },
    ]);
  });

  /**
   * `is_visible = FALSE` is the REGISTRATION path (spec 022): such a type can
   * never be bought, and containment guarantees it can never be bundled. Offering
   * it would build a package the API refuses on save.
   */
  it("does not offer a registration-only ticket type", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Tickets" }));

    expect(
      screen.getByRole("checkbox", { name: /adult/i }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /invitation/i })).toBeNull();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <PackageFormDialog
        event={event}
        ticketTypes={ticketTypes}
        workspace="super-admin"
        open={false}
        onClose={() => {}}
      />,
    );

    expect(container.textContent).toBe("");
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A FREE PACKAGE OPENS AT 0,00, NOT BLANK (FR-249).
   *
   * The till's formatter strips every leading zero so an operator can clear a
   * mis-key, which renders `0.00` as an EMPTY box — and an empty price is then
   * refused on save, so the package could not be edited at all until someone
   * invented a price for it. `formatPriceEntry` is what makes zero expressible.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("opens a FREE package at 0,00 rather than an empty box", () => {
    open({ pkg: { ...(pkg as object), price: "0.00" } as never });

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "0,00",
    );
  });

  it("shows an existing price with id-ID grouping", () => {
    open({ pkg });

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "500.000,00",
    );
  });
});
