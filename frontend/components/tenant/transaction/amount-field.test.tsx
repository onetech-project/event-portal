import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { AmountField } from "./amount-field";

afterEach(cleanup);

/**
 * FR-079's counter-side half.
 *
 * The API is the enforcement (FR-080) and is tested where it lives. What is
 * asserted here is the part the operator experiences: that the reason for the
 * refusal is on screen, and that it is on screen BEFORE they press anything.
 */
describe("AmountField", () => {
  it("says nothing about a field nobody has typed in", () => {
    render(<AmountField value="" onChange={mock()} minimum="10000" />);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the floor while the amount is below it", () => {
    render(<AmountField value="5000" onChange={mock()} minimum="10000" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The minimum sale is Rp10.000.",
    );
  });

  it("clears the reason once the amount reaches the floor", () => {
    render(<AmountField value="10.000" onChange={mock()} minimum="10000" />);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains an entry it cannot read as money", () => {
    render(
      <AmountField value="fifty thousand" onChange={mock()} minimum="10000" />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/like 50\.000/);
  });

  /**
   * The server saw the submission; this browser only saw a scan.
   *
   * If an admin raises the floor between the two, the local check passes and
   * the API refuses. Showing the local "all fine" over the server's refusal
   * would leave the operator pressing a button that keeps failing silently.
   */
  it("lets the API's objection outrank its own", () => {
    render(
      <AmountField
        value="10000"
        onChange={mock()}
        minimum="10000"
        error="The minimum transaction is Rp 25000."
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The minimum transaction is Rp 25000.",
    );
  });

  /**
   * Cents-first, like a card terminal: the digit shifts in from the right.
   *
   * The field FORMATS rather than passing through, and that is the point — an
   * operator has no decimal key to slip on, so the 100× error a stray comma
   * produces cannot be made.
   */
  it("shifts a typed digit in from the right", async () => {
    const user = userEvent.setup();
    const onChange = mock();
    render(<AmountField value="" onChange={onChange} minimum="10000" />);

    await user.type(screen.getByRole("textbox"), "5");

    expect(onChange).toHaveBeenCalledWith("0,05");
  });

  it("groups thousands as the amount grows", async () => {
    const user = userEvent.setup();
    const onChange = mock();
    // The field is controlled, so each keystroke is reported against the value
    // it was given — this asserts the transformation, not accumulation.
    render(
      <AmountField value="1.000,00" onChange={onChange} minimum="10000" />,
    );

    await user.type(screen.getByRole("textbox"), "0");

    expect(onChange).toHaveBeenCalledWith("10.000,00");
  });

  /**
   * `type="number"` would strip the dot grouping money is written with here,
   * and puts a spinner on a counter device where a stray scroll changes the
   * figure being charged.
   */
  it("is a text box with a numeric keypad, not a number input", () => {
    render(<AmountField value="" onChange={mock()} minimum="10000" />);

    const input = screen.getByRole("textbox");
    // `decimal` rather than `numeric`, so the phone keypad is the one carrying
    // a separator — the field shows one, and a keypad without it looks broken.
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).not.toHaveAttribute("type", "number");
  });
});
