import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const changePassword = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
// The component now also toasts unplaced field errors and its own message
// through `useFormErrors` (FR-016b, amended 2026-09-24), which calls
// `toast.error` and `toast.dismiss` in addition to this file's own
// `toast.success` — a mock missing either throws a TypeError.
const toast = {
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
};

vi.mock("sonner", () => ({ toast }));

vi.mock("@/services/auth/change-password", () => ({
  changePassword: (...args: unknown[]) => changePassword(...args),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/admin/profile",
  useSearchParams: () => new URLSearchParams(),
}));

const { ChangePasswordForm } = await import("./change-password-form");

beforeEach(() => {
  changePassword.mockReset().mockResolvedValue({ status: "success" });
  refresh.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  toast.dismiss.mockReset();
});

afterEach(cleanup);

/** The generated value on screen — readonly text, not an input. */
function shownPassword(): string {
  const value = document.querySelector(".font-mono");
  return value?.textContent ?? "";
}

async function fillAndSave(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/Current password/), "old-one");
  await user.click(screen.getByRole("button", { name: "Save" }));
}

describe("ChangePasswordForm", () => {
  /**
   * FR-225. The new password is GENERATED, not typed — `proposePassword` behind
   * a readonly control, which is FR-196's mechanism on its third caller.
   *
   * The assertion is that what was SHOWN is what was SENT. A form that
   * generated a value for display and submitted something else would look
   * perfect and hand the user a password their account does not have.
   */
  it("submits the generated password that is on screen", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    const generated = shownPassword();
    expect(generated).not.toBe("");

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() =>
      expect(changePassword).toHaveBeenCalledWith({
        currentPassword: "old-one",
        newPassword: generated,
      }),
    );
  });

  // Readonly by construction: there is no input to type into. The user cannot
  // choose a password on this surface (FR-225).
  it("offers no way to type a new password", () => {
    render(<ChangePasswordForm />);

    expect(screen.queryByLabelText(/New password/)).toBeNull();
    expect(shownPassword()).not.toBe("");
  });

  it("rerolls to a different value", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    const first = shownPassword();
    await user.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );

    expect(shownPassword()).not.toBe(first);
  });

  /**
   * FR-050's current-password requirement, which matters more than it looks:
   * this session SURVIVES the change, so without the field an unlocked screen
   * is a permanent account takeover rather than a temporary one.
   */
  it("holds Save until the current password is given", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(screen.getByLabelText(/Current password/), "old-one");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  // FR-225: Save confirms BEFORE anything is sent. A dialog raised after the
  // write would be a notification wearing a Cancel button.
  it("sends nothing until the confirmation is accepted", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await fillAndSave(user);

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });

  /**
   * ─────────────────────────────────────────────────────────────────────────
   * THE ASSERTION THIS FILE EXISTS FOR.
   *
   * The feature request that produced this screen asked for a dialog saying
   * "the password will change and you will need to login again". That sentence
   * describes a different system: `Service.ChangePassword` ends every OTHER
   * session and KEEPS the caller's, and the reason is at the call site —
   * signing someone out of the browser they are currently typing in is a
   * strange reward for good hygiene.
   *
   * The 2026-09-11 clarification corrected the WORDING, not the behaviour. This
   * pins it, because the wrong sentence is the one someone will write back in.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("warns about other devices, and does not promise a re-login", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    const dialog = await screen.findByRole("dialog");

    expect(within(dialog).getByText(/other device/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/stay signed in here/i),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/sign in again/i)).toBeNull();
    expect(within(dialog).queryByText(/log ?in again/i)).toBeNull();
  });

  /**
   * FR-226 + trap 7: "Last changed" sits in the card above this form and is
   * rendered by a server component. Refreshing asks the server what actually
   * happened; writing `new Date()` into client state would show a date the
   * database might not hold.
   */
  it("re-reads the server after a successful change", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  /**
   * ─────────────────────────────────────────────────────────────────────────
   * THE OUTCOME IS A TOAST, AND THAT IS WHAT MAKES CLOSING THE SECTION SAFE.
   *
   * An inline alert lived INSIDE the collapsible, so closing on success
   * unmounted the confirmation with it — the button was pressed and the panel
   * vanished, saying nothing. A toast is portalled to `<body>` by `StaffTheme`,
   * so it outlives the form that raised it.
   *
   * Closing earns its own keep: the form regenerates a proposal on mount, so a
   * section left open after a successful change shows a fresh password that is
   * NOT the one the account now has. Somebody would copy it.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("announces the change in a toast and asks to be closed", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<ChangePasswordForm onDone={onDone} />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(toast.success.mock.calls[0]?.[0]).toBe("Password changed");
    expect(onDone).toHaveBeenCalled();
  });

  // The committed value must not stay on screen: a second change in the same
  // visit would otherwise show a password that already worked, beside a form
  // that would not resubmit it.
  it("regenerates the proposal after a successful change", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    const generated = shownPassword();
    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(shownPassword()).not.toBe(generated);
  });

  /**
   * FR-020: there is no self-service recovery of any kind, because the system
   * sends no email to recover over.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * THIS TEST LOST ITS FIRST HALF ON 2026-09-11, AND THE LOSS IS NOT NOTHING.
   *
   * The form carried the sentence "Forgotten your password? Ask an
   * administrator to reset it — there is no self-service reset"; it was removed
   * from the page and has not reappeared on any other profile surface.
   *
   * FR-020's requirement is that a surface touching a credential SAYS there is
   * no self-service recovery, so a user hunting for a reset is told rather than
   * left hunting. Nothing on this screen says it now. That is a known
   * divergence from the spec, recorded here rather than quietly dropped — if
   * the sentence returns, restore the assertion with it.
   * ─────────────────────────────────────────────────────────────────────────
   *
   * What still holds, and is still worth asserting: no DEAD link is offered.
   * A "forgot password" link that goes nowhere is the worse half of the failure,
   * because it invites the hunt instead of merely failing to prevent it.
   */
  it("offers no dead forgot-password link", () => {
    render(<ChangePasswordForm />);

    expect(screen.queryByRole("link", { name: /forgot/i })).toBeNull();
  });

  /**
   * FR-210's warning, and it is LOAD-BEARING on this screen rather than
   * decoration. A user who does not copy the value has lost the account —
   * FR-020 leaves no self-service recovery — and because this session survives
   * they will not find out now, but whenever it expires.
   */
  it("warns that the password will not be shown again", () => {
    render(<ChangePasswordForm />);

    expect(screen.getByText(/will not be shown again/i)).toBeInTheDocument();
  });

  /**
   * The change ends every other session, and a user who is not told wonders why
   * their other device signed out — so the toast says both halves: the others
   * are gone, and THIS one is not.
   */
  it("tells the user what happened to their other devices", async () => {
    const user = userEvent.setup();
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    const description = String(
      (toast.success.mock.calls[0]?.[1] as { description?: string })
        ?.description ?? "",
    );
    expect(description).toMatch(/signed out/i);
    expect(description).toMatch(/still signed in here/i);
  });

  it("puts a rejected current password against its own field", async () => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue({
      status: "error",
      fieldErrors: { currentPassword: "That password is not correct." },
    });
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(
      await screen.findByText("That password is not correct."),
    ).toBeInTheDocument();
    // On its field, and only there: the form's own alert has nothing to repeat.
    expect(screen.getAllByText("That password is not correct.")).toHaveLength(
      1,
    );
  });

  /*
    FR-016b, amended 2026-09-24. No message, and a name this form has no slot
    for — the API's own `current_password`, which `changePassword` does not
    rename. It used to be held in state that nothing rendered, so a refused
    change looked like a Save that did nothing; now it is toasted rather than
    rendered inside the form.
  */
  it("toasts a field error it has no slot for", async () => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue({
      status: "error",
      fieldErrors: { current_password: "Enter your current password." },
    });
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Enter your current password.",
        expect.anything(),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says why a change was refused when the refusal names no field", async () => {
    const user = userEvent.setup();
    changePassword.mockResolvedValue({
      status: "error",
      message: "Your session has expired. Please sign in again.",
    });
    render(<ChangePasswordForm />);

    await fillAndSave(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Your session has expired. Please sign in again.",
        expect.anything(),
      ),
    );
  });

  // A shoulder-surfer behind a counter is the exact threat model for a staff
  // device. The current password is masked; the generated one is deliberately
  // NOT, because it has to be read and copied before it is committed.
  it("masks the password being replaced", () => {
    render(<ChangePasswordForm />);

    expect(screen.getByLabelText(/Current password/)).toHaveAttribute(
      "type",
      "password",
    );
  });
});
