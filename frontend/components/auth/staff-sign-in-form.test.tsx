import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const replace = vi.hoisted(() => vi.fn());
let search = new URLSearchParams();

// `useSearchParams` as well as `useRouter`: the form reads `next` and `reason`
// from the URL now rather than taking them as props, which is what keeps
// `/login` a static page. `mock.module` is process-wide, so both must be
// exported here or a neighbouring file loses whichever is missing.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => search,
  // The form reads the path to decide whether the helpdesk note applies; a
  // `let` so a scenario can put itself on a different workspace's screen.
  usePathname: () => pathname,
}));

let pathname = "/tenant/login";

const signIn = vi.fn();
vi.mock("@/services/auth/sign-in", () => ({
  signIn: (...args: unknown[]) => signIn(...args),
}));

const { StaffSignInForm } = await import("./staff-sign-in-form");

/**
 * The form, plus the Toaster it needs to show what it now toasts (FR-016b,
 * amended 2026-09-24).
 *
 * THE TOASTER COMES FIRST, exactly as `SignInScreen` mounts it. Sonner's Toaster
 * subscribes in an effect and replays nothing, and React runs effects child-first
 * — so with the Toaster second, the `?reason=expired` notice the form raises from
 * its own mount effect is published to nobody and lost. That was a real defect on
 * the sign-in screen, not a testing artefact; this ordering is what reproduces the
 * shipped tree rather than a friendlier one.
 */
function renderForm(subtitle = "Please log in to access your game master") {
  return render(
    <>
      <Toaster />
      <StaffSignInForm subtitle={subtitle} />
    </>,
  );
}

beforeEach(() => {
  // Reset per test: both are module state, so a scenario that sets
  // `reason=expired` or moves to another workspace would otherwise leak into
  // its neighbours.
  search = new URLSearchParams();
  pathname = "/tenant/login";
  replace.mockReset();
  signIn
    .mockReset()
    .mockResolvedValue({ status: "success", redirectTo: "/tenant" });
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the credential field", () => {
  /**
   * The regression that motivated deleting the PIN variant.
   *
   * The API issues TWELVE characters from `randcode`'s alphabet
   * ("23456789ABCDEFGHJKLMNPQRSTUVWXYZ" — letters included). The old six-slot,
   * digits-only entry could hold neither the length nor the letters, so a
   * Tenant or Game Master could not type their own credential and those two
   * workspaces were unreachable through the UI.
   */
  it("accepts the 12-character alphanumeric password the API issues", async () => {
    renderForm();
    const user = userEvent.setup();

    const issued = "K7M2PQR9TXAB";
    const field = screen.getByLabelText("Password");
    await user.type(field, issued);

    expect(field).toHaveValue(issued);
  });

  it("is an ordinary password box, with no digit-only entry left anywhere", () => {
    renderForm();

    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.queryByText(/PIN/i)).not.toBeInTheDocument();
  });

  it("asks for a username", () => {
    renderForm();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });
});

describe("what the screen promises", () => {
  it("points a locked-out operator at a person, and offers no link", () => {
    // FR-020: the system sends no email to recover over, so an operator who has
    // forgotten their password must be told who to ask. A dead "forgot
    // password" link is the failure this prevents — someone hunting for
    // something that does not exist.
    //
    // Asserted on the ROUTE OUT rather than on the wording. The sentence was
    // rewritten on 2026-09-03 and pinning it verbatim made a copy edit look
    // like a regression; what must not change is that a human is named and no
    // self-service affordance is offered.
    renderForm();

    expect(screen.getByText(/helpdesk/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /forgot|reset|recover/i }),
    ).not.toBeInTheDocument();
  });

  /**
   * The Super Admin's screen is the exception, decided 2026-09-03.
   *
   * There is no helpdesk above a Super Admin — the note would tell the person
   * who runs the deployment to contact themselves. The cost is stated: this is
   * the one sign-in surface that now says nothing about recovery, so FR-020's
   * "every surface" is narrowed to every surface with someone to escalate to.
   */
  it("omits the helpdesk note where there is nobody to escalate to", () => {
    pathname = "/super-admin/login";
    renderForm("Please log in to the console");

    expect(screen.queryByText(/helpdesk/i)).toBeNull();
    expect(
      screen.queryByRole("link", { name: /forgot|reset|recover/i }),
    ).not.toBeInTheDocument();
  });

  it("toasts an expired session (FR-016b, amended 2026-09-24)", async () => {
    // No more inline alert above the fields, which vanished the moment a
    // refusal arrived and shifted the whole form up under the pointer of
    // someone who had just pressed "Get Started".
    search = new URLSearchParams({ reason: "expired" });
    renderForm();
    expect(await screen.findByText(/session expired/i)).toBeInTheDocument();
  });
});

describe("submitting", () => {
  it("sends the typed credential and follows the destination", async () => {
    const user = userEvent.setup();
    search = new URLSearchParams({ next: "/tenant/scan" });
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "123456");
    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() => expect(signIn).toHaveBeenCalled());
    expect(signIn).toHaveBeenCalledWith(
      { username: "tenant-01", password: "123456" },
      "/tenant/scan",
    );
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/tenant"));
  });

  it("shows the API's refusal without navigating", async () => {
    signIn.mockResolvedValue({
      status: "error",
      message: "Those sign-in details are incorrect.",
    });
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "123456");
    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() =>
      expect(
        screen.getByText("Those sign-in details are incorrect."),
      ).toBeInTheDocument(),
    );
    expect(replace).not.toHaveBeenCalled();
  });

  /**
   * Spec 028 FR-276, in the form's own terms. The component is unit-tested on its
   * own; what only this file can show is that react-hook-form still receives the
   * value through the merged ref, and that a REFUSED attempt — the form stays on
   * screen — leaves the password masked.
   */
  it("masks a shown password again when the sign-in is refused", async () => {
    signIn.mockResolvedValue({
      status: "error",
      message: "Those sign-in details are incorrect.",
    });
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "Xy7Kp2Qm9Rt4");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() =>
      expect(
        screen.getByText("Those sign-in details are incorrect."),
      ).toBeInTheDocument(),
    );
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "type",
      "password",
    );
    // The value reached the action through the component — the ref merge did
    // not detach react-hook-form.
    expect(signIn).toHaveBeenCalledWith(
      { username: "tenant-01", password: "Xy7Kp2Qm9Rt4" },
      undefined,
    );
  });

  it("renders a server-reported field error like a local one", async () => {
    signIn.mockResolvedValue({
      status: "error",
      fieldErrors: { username: "No such account." },
    });
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "123456");
    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() =>
      expect(screen.getByText("No such account.")).toBeInTheDocument(),
    );
  });

  /*
    FR-016b, amended 2026-09-24. No message, and a name neither box renders.
    The form used to hand every name to `setError`, which filed this one where
    nothing shows it — so the press re-rendered an unchanged form. It is
    toasted now rather than rendered in an alert inside the form.
  */
  it("toasts a field error neither box renders", async () => {
    signIn.mockResolvedValue({
      status: "error",
      fieldErrors: { email: "Sign in with your username, not an address." },
    });
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "123456");
    await user.click(screen.getByRole("button", { name: /get started/i }));

    expect(
      await screen.findByText("Sign in with your username, not an address."),
    ).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("clears the last refusal when the form is submitted again", async () => {
    signIn
      .mockResolvedValueOnce({
        status: "error",
        message: "Those sign-in details are incorrect.",
      })
      .mockReturnValueOnce(new Promise(() => {}));
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "123456");
    await user.click(screen.getByRole("button", { name: /get started/i }));
    await screen.findByText("Those sign-in details are incorrect.");

    // The second attempt never answers, so what is asserted is the moment it
    // STARTS: the first attempt's refusal no longer describes anything.
    await user.click(screen.getByRole("button", { name: /get started/i }));
    await waitFor(() =>
      expect(
        screen.queryByText("Those sign-in details are incorrect."),
      ).toBeNull(),
    );
  });

  it("does not reach the API for a credential the schema already refuses", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Username"), "tenant-01");
    await user.type(screen.getByLabelText("Password"), "12345");
    await user.click(screen.getByRole("button", { name: /get started/i }));

    await waitFor(() =>
      expect(screen.getByText(/at least 6 characters/i)).toBeInTheDocument(),
    );
    expect(signIn).not.toHaveBeenCalled();
  });
});
