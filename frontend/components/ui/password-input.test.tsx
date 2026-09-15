import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { PasswordInput } from "./password-input";

afterEach(cleanup);

/**
 * The component in the shape its caller uses it: labelled by `htmlFor`, inside a
 * form whose submit is handled in JavaScript — as the sign-in form's is.
 */
function renderInForm(
  props: React.ComponentProps<typeof PasswordInput> = {},
  onSubmit = mock((e: React.FormEvent) => e.preventDefault()),
) {
  render(
    <form onSubmit={onSubmit} aria-label="Sign in">
      <label htmlFor="pw">Password</label>
      <PasswordInput id="pw" {...props} />
      <button type="submit">Let&apos;s get started!</button>
    </form>,
  );
  return { field: screen.getByLabelText("Password"), onSubmit };
}

describe("PasswordInput", () => {
  it("starts masked, with a button to show the password", () => {
    const { field } = renderInForm();

    expect(field).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: "Show password" }),
    ).toBeInTheDocument();
  });

  it("shows and hides what was typed, and names what pressing will do", async () => {
    const user = userEvent.setup();
    const { field } = renderInForm();
    await user.type(field, "Xy7Kp2Qm9Rt4");

    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");
    expect(field).toHaveValue("Xy7Kp2Qm9Rt4");

    await user.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field).toHaveAttribute("type", "password");
  });

  /** A button in a form submits by default. The eye must never sign anyone in. */
  it("never submits the form it sits in", async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderInForm();

    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(toggle).toHaveAttribute("type", "button");
    await user.click(toggle);

    expect(onSubmit).not.toHaveBeenCalled();
  });

  /**
   * FR-276. Submitting masks it again, whatever the outcome — the refused
   * sign-in leaves the form on screen, and must not leave the password readable.
   * The form's own handler calls `preventDefault`, as react-hook-form's does.
   */
  it("masks the password again when its form is submitted", async () => {
    const user = userEvent.setup();
    const { field, onSubmit } = renderInForm();
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(field).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: /get started/i }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(field).toHaveAttribute("type", "password");
    expect(
      screen.getByRole("button", { name: "Show password" }),
    ).toBeInTheDocument();
  });

  /**
   * A phone keyboard capitalises and autocorrects a `type="text"` field. These
   * are set whatever the caller passes, because a revealed password is exactly
   * the text they would "fix".
   */
  it("keeps the keyboard from editing the password, whatever the caller asks", () => {
    const { field } = renderInForm({ autoCapitalize: "sentences" });

    expect(field).toHaveAttribute("autocapitalize", "none");
    expect(field).toHaveAttribute("autocorrect", "off");
    expect(field).toHaveAttribute("spellcheck", "false");
  });

  it("passes the caller's own attributes through", () => {
    const { field } = renderInForm({
      autoComplete: "current-password",
      placeholder: "Enter your Password",
      name: "password",
    });

    expect(field).toHaveAttribute("autocomplete", "current-password");
    expect(field).toHaveAttribute("placeholder", "Enter your Password");
    expect(field).toHaveAttribute("name", "password");
  });

  /** react-hook-form's `register` hands a callback ref; it must still get the input. */
  it("forwards a callback ref to the input", () => {
    // Widened by assertion: a plain `= null` narrows it to `null` for good.
    let received = null as HTMLInputElement | null;
    renderInForm({
      ref: (node: HTMLInputElement | null) => {
        received = node;
      },
    });

    expect(received).toBe(screen.getByLabelText<HTMLInputElement>("Password"));
  });
});
