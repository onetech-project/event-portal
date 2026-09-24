import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

// The workspace comes from the ADDRESS now, not from a prop, so the path this
// dialog is displayed at is what picks the API route it saves through.
const pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
const saveTicketType = vi.fn(async () => ({ status: "success" }) as never);
// `deleteTicketType` is stubbed although nothing here deletes: `mock.module`
// replaces the whole module for the WHOLE run unless `bun test` is given
// `--isolate`, so a mock listing only the exports one file uses breaks the next
// file's import of the same module. `tickets-panel.test.tsx` needs this one.
const deleteTicketType = vi.fn(async () => ({ status: "success" }) as never);
vi.mock("@/services/ticket/save-ticket-type", () => ({
  saveTicketType,
  deleteTicketType,
}));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { TicketFormDialog } = await import("./ticket-form-dialog");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});

afterEach(() => {
  cleanup();
  saveTicketType.mockClear();
});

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
    render(<TicketFormDialog event={event} open onClose={() => {}} />);

    expect(screen.getByText("Create ticket")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create" })).toBeInTheDocument();
  });

  it("edits when given one, prefilled", () => {
    render(
      <TicketFormDialog
        event={event}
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
    render(<TicketFormDialog event={event} open onClose={() => {}} />);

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
    render(<TicketFormDialog event={event} open onClose={() => {}} />);

    expect(screen.getByText("Sales Start - End")).toBeInTheDocument();
    expect(screen.getByText("Event Start - End")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <TicketFormDialog event={event} open={false} onClose={() => {}} />,
    );

    expect(container.textContent).toBe("");
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A FREE ITEM OPENS AT 0, NOT BLANK (FR-246, FR-249).
   *
   * Free registration is shipped and its ticket type is priced `0.00`. The
   * till's formatter strips every leading zero so an operator can clear a
   * mis-key, which renders `0.00` as an EMPTY box — and an empty price is then
   * refused on save, so the item could not be edited at all until someone
   * invented a price for it. `priceEntryFromApi` is what makes zero
   * expressible — as a bare `0`, which one backspace clears again.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("opens a FREE ticket at 0 rather than an empty box", () => {
    render(
      <TicketFormDialog
        event={event}
        ticketType={{ ...(ticketType as object), price: "0.00" } as never}
        open
        onClose={() => {}}
      />,
    );

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "0",
    );
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A REFUSAL THIS DIALOG CANNOT PLACE IS STILL SHOWN, IN A TOAST (FR-016b,
   * amended 2026-09-24).
   *
   * The defect of 2026-09-17: a save refused with its errors filed under
   * `event_start_date` showed NOTHING — no input has that name, and the message
   * had been dropped for arriving beside field errors. The fixture carries NO
   * message on purpose, which is what `actionFailure` still sends for a field
   * map; the sentence must reach the toast on its own.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("toasts a field error under a name it does not render", async () => {
    saveTicketType.mockResolvedValueOnce({
      status: "error",
      fieldErrors: {
        event_start_date: "The admission window must fall inside the event.",
      },
    } as never);
    render(
      <>
        <TicketFormDialog
          event={event}
          ticketType={ticketType}
          open
          onClose={() => {}}
        />
        <Toaster />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const sentence = await screen.findByText(
      "The admission window must fall inside the event.",
    );
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });

  /**
   * And one it CAN place goes on its input, not into a toast: the message
   * above errors that already name their fields is noise (data-model §18).
   */
  it("places a field error it renders on that field, and toasts nothing", async () => {
    saveTicketType.mockResolvedValueOnce({
      status: "error",
      message: "Some fields are missing or invalid.",
      fieldErrors: { name: "A ticket type with that name already exists." },
    } as never);
    render(
      <>
        <TicketFormDialog
          event={event}
          ticketType={ticketType}
          open
          onClose={() => {}}
        />
        <Toaster />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const sentence = await screen.findByText(
      "A ticket type with that name already exists.",
    );
    expect(sentence.closest("[data-sonner-toast]")).toBeNull();
    await waitFor(() => expect(saveTicketType).toHaveBeenCalledTimes(1));
    expect(
      screen.queryAllByText("Some fields are missing or invalid.").length,
    ).toBe(0);
  });

  /*
    FR-016d. A window refused as outside the event names the event's DATES, in
    the range control's own format — the API cannot, not knowing this browser's
    zone. Expected text is built from the same conversions, so the test holds in
    any zone the suite runs in.
  */
  it("names the event's dates when its own window falls outside the event", async () => {
    const { toDateTimeLocal } = await import("@/lib/format");
    const { formatDateTimeLocal, parseDateTimeLocal } =
      await import("@/lib/format/date-time-local");
    const shown = (iso: string) => {
      const local = toDateTimeLocal(iso);
      return formatDateTimeLocal(
        parseDateTimeLocal(local)!,
        local.slice(11, 16),
      );
    };
    saveTicketType.mockResolvedValueOnce({
      status: "error",
      message: "Some fields are missing or invalid.",
      fieldErrors: { eventStart: "Must fall within the event's own dates." },
    } as never);
    render(
      <TicketFormDialog
        event={event}
        ticketType={
          {
            ...(ticketType as object),
            event_start: "2026-09-10T00:00:00Z",
          } as never
        }
        open
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        `Must fall within the event: ${shown("2026-09-20T00:00:00Z")} — ${shown("2026-09-30T00:00:00Z")}`,
      ),
    ).toBeInTheDocument();
  });

  // The window is INSIDE the event this dialog holds, so that event is stale —
  // moved in another tab — and printing its dates would be a confident wrong
  // answer. The API's sentence stands.
  it("keeps the API's sentence when its own window is inside the event it holds", async () => {
    saveTicketType.mockResolvedValueOnce({
      status: "error",
      message: "Some fields are missing or invalid.",
      fieldErrors: { eventStart: "Must fall within the event's own dates." },
    } as never);
    render(
      <TicketFormDialog
        event={event}
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Must fall within the event's own dates."),
    ).toBeInTheDocument();
  });

  it("shows an existing price with id-ID grouping", () => {
    render(
      <TicketFormDialog
        event={event}
        ticketType={ticketType}
        open
        onClose={() => {}}
      />,
    );

    expect((screen.getByLabelText("Price") as HTMLInputElement).value).toBe(
      "150.000",
    );
  });
});
