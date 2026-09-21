import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

// `ServerDataTable` inside the list reads the address for its paging state, so
// the whole navigation surface has to exist before it renders — and the surface
// the list and the form write is read from that address too.
// `const`, not `let`: no test here renders at a second address — `prefer-const`
// refuses the mutable form until one does.
const pathname = "/admin/event";
const params: Record<string, string> = {};
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => pathname,
  useParams: () => params,
  useSearchParams: () => new URLSearchParams(),
}));

const { FeeTabPanel } = await import("./fee-tab-panel");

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
    event_id: "e-1",
    editable: true,
    created_at: null,
    updated_at: null,
    ...over,
  };
}

function page(items: FeeAdminView[]): Page<FeeAdminView> {
  return { items, page: 1, limit: 20, total: items.length, total_pages: 1 };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * THE FORM IS A DIALOG NOW (spec 027 FR-257), NOT A PERMANENT SECOND COLUMN.
 *
 * It used to occupy a 340px column whether or not anyone was editing, so the
 * table was never full width and an empty form took a third of the tab. The
 * panel still owns only the SELECTION — which row is being edited — because that
 * is the one piece of state neither the table nor the form holds alone.
 * ═══════════════════════════════════════════════════════════════════════════════
 */
describe("FeeTabPanel", () => {
  it("shows no form until one is asked for", () => {
    render(<FeeTabPanel fees={page([fee()])} />);

    expect(screen.queryByText(/create fee/i)).toBeNull();
    expect(screen.queryByText(/edit service fee/i)).toBeNull();
  });

  it("opens a create dialog from the toolbar", () => {
    render(<FeeTabPanel fees={page([fee()])} />);

    fireEvent.click(screen.getByRole("button", { name: /new fee/i }));

    expect(screen.getByText("Create fee")).toBeInTheDocument();
  });

  it("opens an edit dialog named for the row that was picked", () => {
    render(<FeeTabPanel fees={page([fee()])} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit Service fee" }));

    // The dialog's accessible name; the heading is also rendered visibly by the
    // form inside it, so a text query would match twice.
    expect(
      screen.getByRole("dialog", { name: "Edit Service fee" }),
    ).toBeInTheDocument();
  });

  /**
   * FR-228: a GLOBAL fee is read-only for EVERY role, the Super Admin included.
   *
   * ABSENCE is the control — there is no edit button to press, rather than a
   * disabled one advertising a capability no role holds. The API refuses such a
   * write independently (FR-218); both halves are required.
   */
  it("offers no way to pick a platform fee", () => {
    render(
      <FeeTabPanel
        fees={page([fee({ scope: "GLOBAL", editable: false, name: "PPN" })])}
      />,
    );

    expect(screen.queryByRole("button", { name: "Edit PPN" })).toBeNull();
    expect(screen.getByText(/managed platform-wide/i)).toBeInTheDocument();
  });

  /** Prefixed filters, because the tab is already in the address (FR-257). */
  it("narrows the table by the search it is given", () => {
    render(
      <FeeTabPanel
        fees={page([fee(), fee({ id: "fee-2", name: "Booking fee" })])}
        search="booking"
      />,
    );

    expect(screen.getByText("Booking fee")).toBeInTheDocument();
    expect(screen.queryByText("Service fee")).toBeNull();
  });

  it("narrows the table by scope", () => {
    render(
      <FeeTabPanel
        fees={page([
          fee(),
          fee({ id: "fee-2", name: "PPN", scope: "GLOBAL", editable: false }),
        ])}
        scope="GLOBAL"
      />,
    );

    expect(screen.getByText("PPN")).toBeInTheDocument();
    expect(screen.queryByText("Service fee")).toBeNull();
  });
});
