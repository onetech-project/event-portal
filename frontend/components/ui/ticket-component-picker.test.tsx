import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import {
  TicketComponentPicker,
  type TicketComponent,
} from "./ticket-component-picker";

afterEach(cleanup);

const OPTIONS = [
  { id: "a", name: "Adult", quota: 20 },
  { id: "b", name: "Child", quota: 30 },
  { id: "c", name: "VIP", quota: 5 },
];

function picker(value: TicketComponent[] = []) {
  const onChange = mock(() => {});
  render(
    <TicketComponentPicker
      options={OPTIONS}
      value={value}
      onChange={onChange}
    />,
  );
  return onChange;
}

function openDropdown() {
  fireEvent.click(screen.getByRole("button", { name: "Tickets" }));
}

describe("TicketComponentPicker", () => {
  it("names each selected ticket on a chip", () => {
    picker([{ ticketTypeId: "a", quantity: 2 }]);

    expect(screen.getByText("Adult")).toBeInTheDocument();
  });

  /**
   * The collapsed field stays ONE LINE however many components a package has —
   * an overflow count stands in for the rest rather than wrapping (FR-249).
   */
  it("counts the components it does not have room for", () => {
    picker([
      { ticketTypeId: "a", quantity: 1 },
      { ticketTypeId: "b", quantity: 1 },
      { ticketTypeId: "c", quantity: 1 },
    ]);

    expect(screen.getByText("+ 1 More")).toBeInTheDocument();
  });

  it("says nothing is chosen rather than showing an empty field", () => {
    picker();
    expect(screen.getByText(/select ticket types/i)).toBeInTheDocument();
  });

  it("removes a component from its chip", () => {
    const onChange = picker([
      { ticketTypeId: "a", quantity: 2 },
      { ticketTypeId: "b", quantity: 1 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Adult" }));

    expect(onChange).toHaveBeenCalledWith([{ ticketTypeId: "b", quantity: 1 }]);
  });

  it("adds a component at one of it, never zero", () => {
    // `CHECK (quantity > 0)` — a component that started at zero would be
    // refused on submit, by a control that had offered it.
    const onChange = picker();
    openDropdown();

    fireEvent.click(screen.getByRole("checkbox", { name: /adult/i }));

    expect(onChange).toHaveBeenCalledWith([{ ticketTypeId: "a", quantity: 1 }]);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE QUANTITY IS EDITABLE, AND ONLY FOR A SELECTED TICKET.
   *
   * A stepper on something the package does not contain is a number with nothing
   * to mean. More importantly, the quantity must exist at all: the console used
   * to send 1 for every component, so a two-adult package could not survive an
   * edit.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("offers a quantity only for the tickets that are selected", () => {
    picker([{ ticketTypeId: "a", quantity: 2 }]);
    openDropdown();

    expect(
      screen.getByRole("spinbutton", { name: /quantity of adult/i }),
    ).toHaveValue(2);
    expect(
      screen.queryByRole("spinbutton", { name: /quantity of child/i }),
    ).toBeNull();
  });

  it("changes one component's quantity and leaves the others alone", () => {
    const onChange = picker([
      { ticketTypeId: "a", quantity: 1 },
      { ticketTypeId: "b", quantity: 3 },
    ]);
    openDropdown();

    fireEvent.change(
      screen.getByRole("spinbutton", { name: /quantity of adult/i }),
      { target: { value: "4" } },
    );

    expect(onChange).toHaveBeenCalledWith([
      { ticketTypeId: "a", quantity: 4 },
      { ticketTypeId: "b", quantity: 3 },
    ]);
  });

  it("clamps a quantity below one rather than sending it", () => {
    const onChange = picker([{ ticketTypeId: "a", quantity: 2 }]);
    openDropdown();

    fireEvent.change(
      screen.getByRole("spinbutton", { name: /quantity of adult/i }),
      { target: { value: "0" } },
    );

    expect(onChange).toHaveBeenCalledWith([{ ticketTypeId: "a", quantity: 1 }]);
  });

  it("shows what limits the bundle beside each option", () => {
    picker();
    openDropdown();

    expect(screen.getByText("5 left")).toBeInTheDocument();
  });

  it("says so when the event has no ticket types to bundle", () => {
    render(
      <TicketComponentPicker options={[]} value={[]} onChange={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Tickets" }));

    expect(screen.getByText(/no ticket types yet/i)).toBeInTheDocument();
  });
});
