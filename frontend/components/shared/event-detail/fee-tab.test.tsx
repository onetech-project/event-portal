import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

// The ADDRESS the tab is rendered at, mutable so a test can say which one —
// the surface it writes is read from here now.
let pathname = "/admin/event";
let params: Record<string, string> = {};
vi.mock("next/navigation", () => ({
  // Every hook the tab's search controls read: the tab is imported AFTER this
  // stub now, so an export missing here fails the file at import.
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => pathname,
  useParams: () => params,
  useSearchParams: () => new URLSearchParams(),
}));
const deleteEventFee = vi.fn(async () => ({ status: "success" }) as never);
// BOTH exports: the tab imports `trimPercent` from the fee form, which imports
// `saveEventFee`, and a stub missing it fails the whole file at import.
vi.mock("@/services/payment/save-event-fee", () => ({
  deleteEventFee,
  saveEventFee: async () => ({ status: "success" }),
}));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { FeeTab } = await import("./fee-tab");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});

afterEach(() => {
  cleanup();
  pathname = "/admin/event";
  params = {};
});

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
        onEdit={() => {}}
      />,
    );

    const row = screen.getByText("PPN").closest("tr")!;
    expect(within(row).queryByRole("button", { name: /edit/i })).toBeNull();
    expect(within(row).queryByRole("button", { name: /delete/i })).toBeNull();
    expect(within(row).getByText(/managed platform-wide/i)).toBeInTheDocument();
  });

  it("offers both controls on the event's own fee", () => {
    render(<FeeTab fees={page([fee()])} onEdit={() => {}} />);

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
    // The Super Admin's address; the surface comes from there, not from a prop.
    pathname = "/super-admin/events/event-1";
    params = { id: "event-1" };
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
        onEdit={() => {}}
      />,
    );

    expect(screen.getByText(/adds no fees of its own/i)).toBeInTheDocument();
  });

  it("does not claim that when the event has its own fee", () => {
    render(<FeeTab fees={page([fee()])} onEdit={() => {}} />);

    expect(screen.queryByText(/adds no fees of its own/i)).toBeNull();
  });

  /**
   * FR-016b, amended 2026-09-24: a delete's refusal is shown whole. The tab
   * renders no field, so a refusal that arrives as field errors — which
   * reading `message` alone replaced with the generic line — reaches the
   * toast as its own sentence.
   */
  it("shows a delete refusal's field errors in a toast", async () => {
    deleteEventFee.mockResolvedValueOnce({
      status: "error",
      fieldErrors: { id: "That fee has already been deleted." },
    } as never);
    render(
      <>
        <FeeTab fees={page([fee()])} onEdit={() => {}} />
        <Toaster />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete Service fee" }));
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    const sentence = await screen.findByText(
      "That fee has already been deleted.",
    );
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });
});
