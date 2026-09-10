import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const toast = { success: mock(), error: mock() };
/*
  Sonner portals to <body> and is mounted by the workspace shell, not by this
  component — the real toast would render nowhere in a component test, so the
  CALL is the assertion.
*/
mock.module("sonner", () => ({ toast }));

const { RegistrationLink } =
  await import("@/components/super-admin/ticket/registration-link");

const written: string[] = [];
const originalClipboard = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

function withClipboard(writeText: (value: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  written.length = 0;
  withClipboard((value) => {
    written.push(value);
    return Promise.resolve();
  });
});

afterEach(() => {
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  } else {
    Reflect.deleteProperty(navigator as object, "clipboard");
  }
  cleanup();
});

function renderLink(over: Record<string, unknown> = {}) {
  return render(
    <RegistrationLink
      slug="gala-dinner"
      ticketTypeId="11111111-2222-3333-4444-555555555555"
      {...over}
    />,
  );
}

const PATH =
  "/events/gala-dinner/register/11111111-2222-3333-4444-555555555555";

describe("RegistrationLink", () => {
  /**
   * The address is spec 022 FR-046's: plural `events`, then `register`, then the
   * TICKET TYPE id. Getting any segment wrong produces a link that lands on a
   * refusal page indistinguishable from every other refusal (FR-012), so the
   * admin would have no way to tell a typo from a closed window.
   */
  it("shows the registration address the guest form is served at", async () => {
    renderLink();

    await waitFor(() =>
      expect(
        screen.getByText(`${window.location.origin}${PATH}`),
      ).toBeInTheDocument(),
    );
  });

  /**
   * ABSOLUTE, not the path. What this produces is handed to someone outside the
   * console — pasted into a message, not into this browser's address bar — and a
   * relative path is not something an invitee can open.
   */
  it("copies an absolute URL", async () => {
    renderLink();

    await userEvent.click(
      screen.getByRole("button", { name: /copy registration link/i }),
    );

    expect(written).toEqual([`${window.location.origin}${PATH}`]);
    expect(toast.success).toHaveBeenCalled();
  });

  /**
   * The clipboard is absent in an insecure context and refusable by permission.
   * A refusal must SAY so — the value is on screen and can be taken by hand, but
   * only if the admin knows the button did nothing.
   */
  it("says so when the clipboard refuses", async () => {
    withClipboard(() => Promise.reject(new Error("denied")));
    renderLink();

    await userEvent.click(
      screen.getByRole("button", { name: /copy registration link/i }),
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  /**
   * A slug or id carrying a URL-significant character must not be able to bend
   * the address it is pasted into.
   */
  it("encodes both segments", async () => {
    renderLink({ slug: "a b/c", ticketTypeId: "x?y" });

    await userEvent.click(
      screen.getByRole("button", { name: /copy registration link/i }),
    );

    expect(written).toEqual([
      `${window.location.origin}/events/a%20b%2Fc/register/x%3Fy`,
    ]);
  });
});
