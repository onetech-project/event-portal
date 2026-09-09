import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { PhoneInput } from "./phone-input";

afterEach(cleanup);

/**
 * The one phone field both audiences use (spec 011 FR-006; spec 027 FR-181).
 *
 * The mask is the subject. `type="tel"` and `inputMode="numeric"` are keyboard
 * HINTS — a physical keyboard types letters straight through both — so a field
 * relying on them accepts anything until a schema complains on blur, which is a
 * correction after the fact rather than a field that cannot go wrong.
 */
describe("PhoneInput", () => {
  it("reports only the digits of what was typed", async () => {
    const onChange = mock();
    render(<PhoneInput value="" onChange={onChange} />);

    await userEvent.type(screen.getByRole("textbox"), "0");
    expect(onChange).toHaveBeenLastCalledWith("0");

    onChange.mockClear();
    await userEvent.type(screen.getByRole("textbox"), "a");
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  /**
   * A pasted "+60 12-345 6789" lands on "60123456789": the separators and the
   * "+" fall away and the number itself does not change form. Whichever form the
   * typist chose — `62…` or `08…` — is what gets stored.
   */
  it("strips punctuation from a pasted number without reshaping it", async () => {
    const onChange = mock();
    render(<PhoneInput value="" onChange={onChange} />);

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.paste("+60 12-345 6789");

    expect(onChange).toHaveBeenLastCalledWith("60123456789");
  });

  /** Fifteen digits is what the server accepts; the field cannot exceed it. */
  it("caps the value at fifteen digits", async () => {
    const onChange = mock();
    render(<PhoneInput value="" onChange={onChange} />);

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.paste("1234567890123456789");

    expect(onChange).toHaveBeenLastCalledWith("123456789012345");
  });

  /**
   * The placeholder must not advertise an example the field would refuse — it is
   * twelve digits, which is the floor raised on 2026-08-13.
   */
  it("offers a placeholder the field would accept", () => {
    render(<PhoneInput value="" onChange={() => {}} />);

    const shown = screen
      .getByRole("textbox")
      .getAttribute("placeholder") as string;
    expect(shown).toMatch(/^\d+$/);
    expect(shown.length).toBeGreaterThanOrEqual(12);
  });

  /** A tel keyboard on a phone, which is the whole point of the input type. */
  it("asks for a numeric keyboard", () => {
    render(<PhoneInput value="" onChange={() => {}} />);

    const field = screen.getByRole("textbox");
    expect(field.getAttribute("type")).toBe("tel");
    expect(field.getAttribute("inputMode")).toBe("numeric");
  });

  /**
   * Existing staff rows hold punctuated numbers written before the mask reached
   * that form. The field must SHOW them rather than blanking, so an admin who
   * opens the dialog to change something else does not silently lose the phone.
   */
  it("displays a stored value that predates the mask", () => {
    render(<PhoneInput value="+60 12-345 6789" onChange={() => {}} />);

    expect(screen.getByDisplayValue("+60 12-345 6789")).toBeTruthy();
  });
});
