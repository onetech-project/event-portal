import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const onIdentified = vi.hoisted(() => vi.fn());
const identifyVisitor = vi.hoisted(() => vi.fn());
vi.mock("@/services/points/visitor/identify-visitor", () => ({
  identifyVisitor: (...args: unknown[]) => identifyVisitor(...args),
}));

const { IdentifyDialog } = await import("./identify-dialog");

beforeEach(() => {
  onIdentified.mockClear();
  identifyVisitor.mockReset();
  identifyVisitor.mockResolvedValue({ status: "success" });
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

afterEach(cleanup);

function open(onClose = vi.fn()) {
  render(
    <>
      <IdentifyDialog
        eventId="ev-1"
        open
        onClose={onClose}
        onIdentified={onIdentified}
      />
      <Toaster />
    </>,
  );
  return { onClose };
}

const NOT_REGISTERED =
  "Email address not registered. Please contact the organizing committee if you're already registered.";

describe("IdentifyDialog", () => {
  it("asks for the email on the e-ticket, and nothing else", async () => {
    open();

    expect(
      await screen.findByText("Welcome to the Manjo Challenge!"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter the email address associated with your e-ticket"),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("name@email.com")).toBeInTheDocument();
    // Principle XII: an assertion, not an account. No password, no code.
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(0);
    expect(document.body.textContent?.toLowerCase()).not.toMatch(
      /\b(sign in|log in|login|password|account)\b/,
    );
  });

  it("will not submit an empty box", async () => {
    open();

    const submit = await screen.findByRole("button", { name: "Continue" });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("name@email.com"), {
      target: { value: "arjuna@gmail.com" },
    });
    expect(submit).not.toBeDisabled();
  });

  /*
    It tells the BOARD rather than refreshing the route: a refresh remounts the
    board and replays its arrival at the visitor who just identified themselves.
  */
  it("identifies the visitor and tells the board to read their standing", async () => {
    const { onClose } = open();

    fireEvent.change(await screen.findByPlaceholderText("name@email.com"), {
      target: { value: "arjuna@gmail.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(onIdentified).toHaveBeenCalled());
    expect(identifyVisitor).toHaveBeenCalledWith("ev-1", {
      email: "arjuna@gmail.com",
    });
    expect(onClose).toHaveBeenCalled();
  });

  /*
    The commonest refusal is a typo in an address the visitor really does hold a
    ticket for. Closing the dialog would make them type it again from memory.
  */
  it("keeps the dialog open with the address intact when the email is not registered", async () => {
    identifyVisitor.mockResolvedValue({
      status: "error",
      code: 404003,
      fieldErrors: { email: NOT_REGISTERED },
    });
    const { onClose } = open();

    const input = await screen.findByPlaceholderText("name@email.com");
    fireEvent.change(input, { target: { value: "stranger@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText(NOT_REGISTERED)).toBeInTheDocument();
    expect(input).toHaveValue("stranger@example.com");
    expect(onClose).not.toHaveBeenCalled();
    expect(onIdentified).not.toHaveBeenCalled();
  });

  /*
    Spec 026 FR-016b. Only the address has a place under the box. A refusal
    about anything else used to be written there too — telling the visitor to
    fix an address that was fine — or, as a field error under another name,
    not shown at all. It is the dialog's own alert now.
  */
  it("toasts what the box cannot carry", async () => {
    identifyVisitor.mockResolvedValue({
      status: "error",
      code: 400001,
      message: "Some fields are missing or invalid.",
      fieldErrors: { event_id: "This event has no leaderboard." },
    });
    open();

    const input = await screen.findByPlaceholderText("name@email.com");
    fireEvent.change(input, { target: { value: "arjuna@gmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    // Toasted, not written under the address (spec 026 FR-016b, amended
    // 2026-09-24) — the Toaster outranks the open dialog, so it is still seen.
    await waitFor(() =>
      expect(document.body).toHaveTextContent("This event has no leaderboard."),
    );
    expect(document.body).toHaveTextContent(
      "Some fields are missing or invalid.",
    );
    expect(input).toHaveAttribute("aria-invalid", "false");
  });

  it("closes on Cancel without asserting anything", async () => {
    const { onClose } = open();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(identifyVisitor).not.toHaveBeenCalled();
  });
});
