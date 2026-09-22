import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AmountField } from "./amount-field";

afterEach(cleanup);

/**
 * The field actually WIRED UP — it keeps what the component reports and hands
 * it back, the way the form does.
 *
 * A harness that discards the value re-formats every keystroke against the same
 * stale string, so it can never see what a run of digits accumulates to.
 */
function Controlled({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  return <AmountField value={value} onChange={setValue} />;
}

/**
 * FR-079's counter-side half.
 *
 * The API is the enforcement (FR-080) and is tested where it lives. What is
 * asserted here is the part the operator experiences: that the reason for the
 * refusal is on screen, and that it is on screen BEFORE they press anything.
 */
describe("AmountField", () => {
  it("says nothing about a field nobody has typed in", () => {
    render(<AmountField value="" onChange={vi.fn()} />);

    expect(screen.queryByRole("alert")).toBeNull();
  });

  /*
   * INVERTED (FR-068, FR-079 withdrawn). These asserted that Rp5.000 was named
   * as below the floor and that the objection cleared at Rp10.000.
   *
   * There is no floor. Any positive amount is submittable — a sale worth no
   * points is still recorded (FR-087) — so the assertion is that SMALL amounts
   * raise nothing at all.
   */
  it("says nothing about any positive amount, however small", () => {
    render(<AmountField value="1" onChange={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();

    cleanup();
    render(<AmountField value="5000" onChange={vi.fn()} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // What remains is malformed input, and zero is the case an operator can
  // actually reach by typing — more easily than before, in fact: the cents
  // formatter this field used to carry stripped every leading zero and emptied
  // the box, so a typed `0` never reached this refusal at all.
  it("refuses zero", () => {
    render(<AmountField value="0" onChange={vi.fn()} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter an amount greater than zero.",
    );
  });

  it("explains an entry it cannot read as money", () => {
    render(<AmountField value="fifty thousand" onChange={vi.fn()} />);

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
        onChange={vi.fn()}

        error="The minimum transaction is Rp 25000."
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The minimum transaction is Rp 25000.",
    );
  });

  /**
   * WHOLE RUPIAH. A typed digit is a rupiah, not a cent.
   *
   * The field FORMATS rather than passing through, and that is the point — an
   * operator has no decimal key to slip on, so the 100× error a stray comma
   * produces cannot be made. What changed is only WHICH end the digits enter
   * from: this was cents-first for a card terminal, so `5` read as `0,05` and
   * every entry carried a `,00` nobody typed.
   */
  it("reads a typed digit as rupiah, not as cents", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<AmountField value="" onChange={onChange} />);

    await user.type(screen.getByRole("textbox"), "5");

    expect(onChange).toHaveBeenCalledWith("5");
  });

  it("groups thousands as the amount grows", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    // The field is controlled, so each keystroke is reported against the value
    // it was given — this asserts the transformation, not accumulation.
    render(<AmountField value="1.000" onChange={onChange} />);

    await user.type(screen.getByRole("textbox"), "0");

    expect(onChange).toHaveBeenCalledWith("10.000");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE REGRESSION THIS FIELD WAS CHANGED FOR.
   *
   * It formatted cents-first, so a cashier typing `10000` was looking at
   * `100,00` and submitting one hundred rupiah. No keystroke may leave a
   * decimal mark behind any more.
   *
   * Asserted against a WIRED-UP box, not a spy: the field is controlled, so a
   * harness that discards what it reports feeds every keystroke back against
   * the same stale value and can only ever see one character's worth of
   * transformation. Accumulation is the half that went wrong.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("shows no cents, however many digits are typed", async () => {
    const user = userEvent.setup();
    render(<Controlled initial="" />);

    const box = screen.getByRole("textbox");
    await user.type(box, "10000");

    expect(box).toHaveValue("10.000");
  });

  /**
   * A pasted cents part is DISCARDED rather than read as rupiah. Without that,
   * pasting `Rp 50.000,00` — the box's own old output — would land on
   * `5.000.000`, which is the 100× error running the other way.
   */
  it("drops a pasted cents part rather than promoting it", async () => {
    const user = userEvent.setup();
    render(<Controlled initial="" />);

    const box = screen.getByRole("textbox");
    await user.click(box);
    await user.paste("Rp 50.000,00");

    expect(box).toHaveValue("50.000");
  });

  /**
   * `type="number"` would strip the dot grouping money is written with here,
   * and puts a spinner on a counter device where a stray scroll changes the
   * figure being charged.
   */
  it("is a text box with a numeric keypad, not a number input", () => {
    render(<AmountField value="" onChange={vi.fn()} />);

    const input = screen.getByRole("textbox");
    // `decimal` rather than `numeric`, so the phone keypad is the one carrying
    // a separator — the field shows one, and a keypad without it looks broken.
    expect(input).toHaveAttribute("inputmode", "decimal");
    expect(input).not.toHaveAttribute("type", "number");
  });
});
