import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";

import { ConfirmDestructiveDialog } from "./confirm-destructive-dialog";

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});
afterEach(cleanup);

const props = {
  title: "Delete this fee?",
  description: "Late fee stops being charged on new orders.",
  confirmLabel: "Yes, delete it",
};

describe("ConfirmDestructiveDialog", () => {
  it("shows nothing until it is opened", () => {
    render(
      <ConfirmDestructiveDialog
        {...props}
        open={false}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names the thing and what happens, so the reader can check before pressing", async () => {
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/delete this fee\?/i)).toBeInTheDocument();
    expect(
      within(dialog).getByText(/stops being charged on new orders/i),
    ).toBeInTheDocument();
  });

  it("confirms only when the confirming button is pressed", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: /yes, delete it/i }),
    );

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels without confirming", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("REQUIRES the caller to word the confirming button", async () => {
    /*
      There is no default label, deliberately. Several callers do not delete
      anything — the tenant one deactivates — and a shared default of "Delete"
      is exactly how a dialog ends up promising an erasure the system never
      performs. The type enforces it; this records why.
    */
    render(
      <ConfirmDestructiveDialog
        title="Deactivate tenant?"
        description="Access is revoked."
        confirmLabel="Yes, deactivate"
        open
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    ).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/delete/i);
  });

  it("disables both controls while the action is in flight", async () => {
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        pending
        pendingLabel="Deleting…"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    // Both, not just the confirming one: cancelling mid-flight would close the
    // dialog over an action that is still going to land.
    expect(
      within(dialog).getByRole("button", { name: /cancel/i }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: /deleting/i }),
    ).toBeDisabled();
  });

  /*
    A REFUSAL IS TOASTED OVER THE DIALOG THAT ASKED (FR-016b, amended
    2026-09-24).

    The dialog renders no alert of its own any more — one that appeared inside
    it grew the dialog under the pointer. The caller's toast has to be SEEN over
    the open dialog, and pressing it must not dismiss the dialog underneath:
    a modal closes on a press of its own backdrop, and nothing else outside it.
  */
  it("renders no refusal of its own", async () => {
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("stays open under a refusal toast, and when the toast is pressed", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(
      <>
        <ConfirmDestructiveDialog
          {...props}
          open
          onConfirm={() => {}}
          onCancel={onCancel}
        />
        <Toaster closeButton />
      </>,
    );
    await screen.findByRole("dialog");

    act(() => {
      toast.error("That fee is used by a paid order.");
    });
    const said = await screen.findByText("That fee is used by a paid order.");
    await user.click(said);

    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("offers no third way out — the two labelled controls are the only exits", async () => {
    render(
      <ConfirmDestructiveDialog
        {...props}
        open
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    // No header X. On a destructive confirmation it reads as a third option
    // whose meaning nobody is sure of.
    expect(within(dialog).getAllByRole("button")).toHaveLength(2);
  });
});
