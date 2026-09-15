import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import { TicketRowActions } from "./ticket-row-actions";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

afterEach(cleanup);

function row(over: Partial<TicketTypeAdminView> = {}) {
  return {
    id: "tt-1",
    event_id: "e1",
    name: "Regular",
    price: "150000.00",
    quota: 10,
    is_visible: true,
    sold_by_status: [],
    ...over,
  } as TicketTypeAdminView;
}

function renderActions(over: Partial<TicketTypeAdminView> = {}, props = {}) {
  return render(
    <TicketRowActions
      row={row(over)}
      eventSlug="jazz-fest"
      onEdit={() => {}}
      onDelete={() => {}}
      {...props}
    />,
  );
}

describe("TicketRowActions", () => {
  /**
   * A column of identical ellipses announces itself identically to a screen
   * reader, and the one thing a reader must be sure of before opening it is
   * which ticket is about to change.
   */
  it("names the trigger for its row", () => {
    renderActions();

    expect(
      screen.getByRole("button", { name: "Actions for Regular" }),
    ).toBeDefined();
  });

  it("reports edit and delete", async () => {
    const onEdit = mock(() => {});
    const onDelete = mock(() => {});
    renderActions({}, { onEdit, onDelete });

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    expect(onDelete).toHaveBeenCalled();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * VISIBLE MEANS PURCHASABLE, AND THE REGISTRATION LINK REFUSES A PURCHASABLE
   * TICKET. Copy link therefore follows `is_visible === false`.
   *
   * The purchasable half is the assertion that matters: the literal reading of
   * the request would have offered a link that refuses every time, and FR-012
   * makes that refusal indistinguishable from "no such ticket".
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("offers Copy link only for a registration-only ticket", async () => {
    renderActions({ is_visible: false });

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));

    expect(
      await screen.findByRole("menuitem", { name: /Copy link/ }),
    ).toBeDefined();
  });

  it("withholds Copy link from a purchasable ticket", async () => {
    renderActions({ is_visible: true });

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    await screen.findByRole("menuitem", { name: /Edit/ });

    expect(
      screen.queryAllByRole("menuitem", { name: /Copy link/ }).length,
    ).toBe(0);
  });

  /** The origin is the browser's own, not a configured base. */
  it("copies the registration URL built from this origin", async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          written.push(value);
        },
      },
    });
    renderActions({ is_visible: false });

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy link/ }));

    await waitFor(() => expect(written.length).toBe(1));
    expect(written[0]).toBe(
      `${window.location.origin}/events/jazz-fest/register/tt-1`,
    );
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A COPY THAT WORKED MUST SAY SO, AND THE MENU CANNOT.
   *
   * FR-259: both outcomes are reported, and an inline state is not a report
   * when the control leaves the screen. Success set `copied`, which renders
   * "Link copied" on the menu item — inside a menu that CLOSES on click, so it
   * was never read. A copy that silently worked and one that silently failed
   * were indistinguishable.
   *
   * THE TOAST CARRIES NO ADDRESS, unlike the refusal below it. The clipboard
   * holds the value here; repeating a registration URL in a toast would put it
   * on a surface containment keeps it off (spec 022 FR-006).
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("says so when the copy succeeds", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
    // THE TOASTER IS PART OF THE ARRANGEMENT, not decoration. `toast()` hands
    // its message to a mounted `<Toaster />` and renders nothing on its own, so
    // a component-only render asserts against a screen the notice could never
    // have reached — a green test for a feature that does not work, or, as
    // here, a red one blaming the component for the fixture.
    render(
      <>
        <TicketRowActions
          row={row({ is_visible: false })}
          eventSlug="jazz-fest"
          onEdit={() => {}}
          onDelete={() => {}}
        />
        <Toaster position="top-center" />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy link/ }));

    expect(await screen.findByText("Ticket link copied")).toBeDefined();
    // The URL is in the clipboard, not on screen.
    expect(screen.queryByText(new RegExp(window.location.origin))).toBeNull();
  });
  /**
   * FR-259, 2026-09-15: the item keeps NO copied state. It used to read "Link
   * copied" with a tick from the first copy on, and nothing reset it — so a menu
   * reopened much later still claimed the clipboard held this link. The toast
   * above is the report; the label must not become a second, lasting one.
   */
  it("still reads Copy link when the menu is reopened after a copy", async () => {
    // Sonner's queue is module-global and outlives `cleanup`: the success test
    // above leaves its "Ticket link copied" behind for this one to trip over.
    toast.dismiss();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
    render(
      <>
        <TicketRowActions
          row={row({ is_visible: false })}
          eventSlug="jazz-fest"
          onEdit={() => {}}
          onDelete={() => {}}
        />
        <Toaster position="top-center" />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy link/ }));
    expect(await screen.findByText("Ticket link copied")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));

    expect(
      await screen.findByRole("menuitem", { name: "Copy link" }),
    ).toBeDefined();
    expect(screen.queryByText("Link copied")).toBeNull();
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * A REFUSED CLIPBOARD MUST NOT SWALLOW THE ADDRESS.
   *
   * `navigator.clipboard` is absent in an insecure context and refusable by
   * permission, and `useCopyToClipboard` reports that as `false` rather than
   * throwing. The menu CLOSES on click, so a copy that quietly took the
   * refusal branch would leave the admin with no signal and no way to reach
   * the address — and containment keeps that address off every other surface
   * by construction (spec 022 FR-006), so there is nowhere else to read it.
   *
   * The assertion is on the URL ITSELF, not on the presence of a message. A
   * refusal notice that does not carry the value tells the admin their copy
   * failed and strands them there, which is the failure that matters.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("shows the address when the clipboard refuses it", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    });
    render(
      <>
        <TicketRowActions
          row={row({ is_visible: false })}
          eventSlug="jazz-fest"
          onEdit={() => {}}
          onDelete={() => {}}
        />
        <Toaster position="top-center" />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Actions for/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Copy link/ }));

    expect(
      await screen.findByText("Could not copy automatically"),
    ).toBeDefined();
    expect(
      await screen.findByText(
        `${window.location.origin}/events/jazz-fest/register/tt-1`,
      ),
    ).toBeDefined();
  });
});
