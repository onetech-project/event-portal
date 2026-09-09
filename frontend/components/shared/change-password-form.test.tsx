import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const changePassword = mock();

mock.module("@/services/auth/change-password", () => ({
  changePassword: (...args: unknown[]) => changePassword(...args),
}));

const { ChangePasswordForm } = await import("./change-password-form");

beforeEach(() => {
  changePassword.mockReset().mockResolvedValue({ status: "success" });
});

afterEach(cleanup);

describe("ChangePasswordForm", () => {
  it("submits both passwords", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await user.type(screen.getByLabelText(/Current password/), "old-one");
    await user.type(screen.getByLabelText(/New password/), "a-new-one");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith({
        currentPassword: "old-one",
        newPassword: "a-new-one",
      }),
    );
  });

  it("holds the submit until the new password is long enough", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    const submit = screen.getByRole("button", { name: "Change password" });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText(/New password/), "short");
    expect(submit).toBeDisabled();
    expect(screen.getByText(/at least 6 characters/)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/New password/), "er");
    expect(submit).toBeEnabled();
  });

  /**
   * FR-020. There is no self-service recovery of any kind, because the system
   * sends no email to recover over.
   *
   * Every surface touching a credential must SAY so rather than leave a dead
   * "forgot password" link — someone hunting for a link that does not exist is
   * the failure this sentence prevents.
   */
  it("says a forgotten password is reset by an admin, and offers no link", () => {
    render(<ChangePasswordForm />);

    expect(
      screen.getByText(/Ask an administrator to reset it/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /forgot/i })).toBeNull();
  });

  // The change ends every other session, and a user who is not told wonders why
  // their other device signed out.
  it("says the other sessions were ended", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await user.type(screen.getByLabelText(/Current password/), "old-one");
    await user.type(screen.getByLabelText(/New password/), "a-new-one");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByText(/signed out/)).toBeInTheDocument();
  });

  it("puts a rejected current password against its own field", async () => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue({
      status: "error",
      fieldErrors: { currentPassword: "That password is not correct." },
    });
    render(<ChangePasswordForm />);

    await user.type(screen.getByLabelText(/Current password/), "wrong");
    await user.type(screen.getByLabelText(/New password/), "a-new-one");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(
      await screen.findByText("That password is not correct."),
    ).toBeInTheDocument();
  });

  // Both boxes are password inputs: a shoulder-surfer behind a counter is the
  // exact threat model for a staff device.
  it("masks both fields", () => {
    render(<ChangePasswordForm />);

    expect(screen.getByLabelText(/Current password/)).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByLabelText(/New password/)).toHaveAttribute(
      "type",
      "password",
    );
  });
});
