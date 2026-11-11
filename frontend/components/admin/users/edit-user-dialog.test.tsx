import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import * as actualStaffService from "@/services/admin/staff";

import type { StaffRow } from "@/types/points/admin";

// Typed as the service's own result, so a FAILURE implementation type-checks.
const updateUser = vi.hoisted(() =>
  vi.fn(async (): ReturnType<typeof actualStaffService.updateUser> => ({
    status: "success",
  })),
);

/** The arguments the dialog sent, typed at the read site rather than on the mock. */
const sentEdits = () =>
  updateUser.mock.calls as unknown as [{ password?: string }, string?][];
const resetStaffPassword = vi.hoisted(() =>
  vi.fn(async () => ({
    status: "success" as const,
    password: "SHOULD-NOT-BE-CALLED",
  })),
);
/*
  SPREAD THE REAL MODULE, never replace it.

  `mock.module` is PROCESS-WIDE: a factory returning only the symbols this file
  cares about deletes every other export for every other test file in the run.
  Measured 2026-09-08 — `{ createUser }` alone broke the edit dialog's suite with
  "Export named 'updateUser' not found", a failure that names a module this file
  does not test and points at no line in it.
*/
vi.mock("@/services/admin/staff", async () => {
  const actual = await vi.importActual<typeof actualStaffService>(
    "@/services/admin/staff",
  );
  return {
    ...actual,
    updateUser,
    resetStaffPassword,
  };
});

const { EditUserDialog } = await import("./edit-user-dialog");

afterEach(cleanup);
beforeEach(() => {
  updateUser.mockClear();
  resetStaffPassword.mockClear();
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

const user: StaffRow = {
  id: "u1",
  username: "budi_884201",
  email: "budi@example.com",
  phone: "+60 12-345 6789",
  display_name: "Budi Santoso",
  role_id: 1,
  role_name: "Tenant",
  is_active: true,
  tenant_id: "t1",
  booth_id: null,
  assignment: "Kopi Kita",
  last_login_at: null,
  event_id: "e1",
  event_name: "MANJO",
  can_edit: true,
  can_delete: true,
};

/**
 * The organisation pickers read through TanStack Query (FR-198), so a render
 * without a client throws "No QueryClient set". `retry: false` keeps a failed
 * fetch from re-running for the length of the test.
 */
function withQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

/** A clipboard that accepts — or, with `refuse`, rejects — what it is given. */
function withClipboard({ refuse = false } = {}) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: refuse
        ? async () => {
            throw new Error("NotAllowedError");
          }
        : async () => {},
    },
  });
}

const saveButton = () => screen.getByRole("button", { name: "Save changes" });
const isDisabled = (el: HTMLElement) => el.hasAttribute("disabled");

function renderDialog(over: Record<string, unknown> = {}) {
  return withQuery(
    <>
      <EditUserDialog
        user={user}
        scope="admin"
        onSaved={() => {}}
        onCancel={() => {}}
        {...over}
      />
      <Toaster />
    </>,
  );
}

describe("EditUserDialog", () => {
  /**
   * FR-007 (2026-09-08): every role signs in with a username, Super Admin
   * included. Research decision 8's role-conditional identifier field was
   * SUPERSEDED the same day and must not be built.
   */
  it("labels the identifier Username, with no email field", () => {
    renderDialog();

    expect(screen.getByDisplayValue("budi_884201")).toBeTruthy();
    expect(screen.queryByDisplayValue("budi@example.com")).toBeNull();
  });

  /** FR-195: four controls. Full name is not among them. */
  it("does not offer the full name", () => {
    renderDialog();
    expect(screen.queryByDisplayValue("Budi Santoso")).toBeNull();
  });

  /**
   * FR-196: Generate only PROPOSES. It must not call the reset endpoint, which
   * applies immediately by design (FR-051) — pressing Generate and then Cancel
   * would otherwise lock the user out of an account the admin left unchanged.
   */
  it("proposes a password without calling the reset endpoint", async () => {
    renderDialog();

    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );

    expect(resetStaffPassword).not.toHaveBeenCalled();
    expect(screen.getByText(/will not be shown again/)).toBeTruthy();
  });

  /**
   * The proposal travels with the save, which is where it becomes real — and,
   * since 2026-09-15, only once it has been copied (FR-196).
   */
  it("sends the proposed password only when the dialog is saved", async () => {
    withClipboard();
    renderDialog();

    await userEvent.click(saveButton());
    expect(sentEdits()[0]?.[0]?.password).toBeUndefined();
    updateUser.mockClear();

    /*
      ═══════════════════════════════════════════════════════════════════════
      WAIT FOR THE FIRST SAVE TO SETTLE BEFORE PRESSING Generate.

      The save runs inside `startTransition`, and `Generate new password` is
      `disabled={pending}` for as long as that transition is in flight.
      `userEvent.click` resolving does NOT mean the transition has committed,
      so on a loaded machine the press landed on a disabled button, nothing
      was proposed, and the run died on the NEXT line — "Copy password" not
      existing, which names a control that was never going to be there rather
      than the press that quietly did nothing.

      It failed roughly one run in a few, and only ever inside a full suite:
      exactly the profile of a race that a fast machine hides. Reproduced on
      demand by holding `updateUser` open for 50ms.
      ═══════════════════════════════════════════════════════════════════════
    */
    const generate = () =>
      screen.getByRole("button", { name: /Generate new password/ });
    await waitFor(() => expect(isDisabled(generate())).toBe(false));

    await userEvent.click(generate());
    await userEvent.click(
      screen.getByRole("button", { name: "Copy password" }),
    );
    await waitFor(() => expect(isDisabled(saveButton())).toBe(false));
    await userEvent.click(saveButton());

    expect(sentEdits()[0]?.[0]?.password).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  /**
   * ─────────────────────────────────────────────────────────────────────────
   * THE CREATE WIZARD'S CONTROL, AND ITS RULE (FR-196, 2026-09-15).
   *
   * The dialog drew its own — a readonly box and a "Generate another" link,
   * with no copy button — so an admin could save a password they had no way to
   * take. Saving is the last moment it can be seen.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("offers no password and never gates Save until one is proposed", async () => {
    renderDialog();

    expect(screen.queryByRole("button", { name: "Copy password" })).toBeNull();
    expect(isDisabled(saveButton())).toBe(false);
  });

  it("renders the wizard's control once a password is proposed, with Save locked", async () => {
    renderDialog();

    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );

    expect(
      screen.getByRole("button", { name: "Copy password" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Generate a different password" }),
    ).toBeInTheDocument();
    expect(isDisabled(saveButton())).toBe(true);
  });

  it("unlocks Save once the password has been copied", async () => {
    withClipboard();
    renderDialog();
    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Copy password" }),
    );

    await waitFor(() => expect(isDisabled(saveButton())).toBe(false));
  });

  /**
   * A REFUSED clipboard unlocks too, as it does in the wizard: the value is
   * still on screen to select by hand, and blocking on a browser permission
   * would make the dialog unusable in a browser that says no.
   */
  it("unlocks Save when the browser refuses the copy", async () => {
    withClipboard({ refuse: true });
    renderDialog();
    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Copy password" }),
    );

    await waitFor(() => expect(isDisabled(saveButton())).toBe(false));
  });

  /**
   * Rerolling RE-LOCKS. Otherwise the admin copies one password, rerolls, and
   * saves the second — the account gets a credential nobody holds.
   */
  it("locks Save again when a different password is generated", async () => {
    withClipboard();
    renderDialog();
    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Copy password" }),
    );
    await waitFor(() => expect(isDisabled(saveButton())).toBe(false));
    const first = screen.getByText(/^[A-Za-z0-9]{12}$/).textContent;

    await userEvent.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );

    expect(isDisabled(saveButton())).toBe(true);
    expect(screen.getByText(/^[A-Za-z0-9]{12}$/).textContent).not.toBe(first);
  });

  /** One warning sentence, the shared one — the dialog's private one is gone. */
  it("carries the shared warning and not its old one", async () => {
    renderDialog();
    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );

    expect(
      screen.getAllByText(
        /Ensure you copy this password\. It will not be shown again\./i,
      ),
    ).toHaveLength(1);
    expect(screen.queryByText(/once you save/i)).toBeNull();
  });

  /**
   * FR-195: a tenant-or-booth role with no assignment has no destination, so
   * the dialog cannot be submitted. The API refuses the same shape regardless
   * (Principle X) — this is the courtesy, not the guard.
   */
  it("cannot be submitted with a booth role and no booth", async () => {
    renderDialog();

    // A CHIP now, not a select option (FR-202, design node 1432-12785).
    await userEvent.click(screen.getByRole("button", { name: /Game Master/ }));

    expect(
      screen
        .getByRole("button", { name: "Save changes" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  /*
    A REFUSAL IS TOASTED, WHILE THE DIALOG THAT WAS SAVED STAYS OPEN (FR-016b,
    amended 2026-09-24).

    It used to go to the roster through `onFailed`, which rendered it behind the
    backdrop; then it moved into an alert inside the dialog itself. A field the
    dialog renders keeps its own slot; anything else is toasted now.
  */
  it("toasts a refusal and stays open", async () => {
    updateUser.mockImplementationOnce(async () => ({
      status: "error",
      message: "That user was not found.",
    }));
    const onSaved = vi.fn();
    renderDialog({ onSaved });

    await userEvent.click(saveButton());

    expect(
      await screen.findByText("That user was not found."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("places a rendered field's error under its own input, and toasts one no input here carries", async () => {
    updateUser.mockImplementationOnce(async () => ({
      status: "error",
      fieldErrors: {
        username: "That username is already taken.",
        booth_id: "That booth belongs to another event.",
      } as Record<string, string>,
    }));
    renderDialog();

    await userEvent.click(saveButton());

    const dialog = await screen.findByRole("dialog");
    const username = within(dialog).getByText("Username").closest("label");
    expect(await within(username!).findByRole("alert")).toHaveTextContent(
      "That username is already taken.",
    );
    // `booth_id` has no input of its own, so it is toasted rather than shown
    // inside the dialog.
    expect(
      await screen.findByText("That booth belongs to another event."),
    ).toBeInTheDocument();
    expect(username!.textContent).not.toContain("another event");
  });
});
