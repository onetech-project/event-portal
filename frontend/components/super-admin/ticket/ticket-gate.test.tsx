import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";

const validateTicket = vi.hoisted(() => vi.fn());
const markTicketUsed = vi.hoisted(() => vi.fn());
vi.mock("@/services/ticket/validate-ticket", () => ({
  validateTicket: (...args: unknown[]) => validateTicket(...args),
  markTicketUsed: (...args: unknown[]) => markTicketUsed(...args),
}));

const { TicketGate } = await import("./ticket-gate");

async function check(code: string) {
  const user = userEvent.setup();
  render(
    <>
      <TicketGate />
      <Toaster />
    </>,
  );
  await user.type(screen.getByLabelText("Ticket code"), code);
  await user.click(screen.getByRole("button", { name: "Check ticket" }));
}

/** The label the scanner's code field is rendered inside. */
const codeField = () =>
  screen.getByText("Ticket code").closest("label") as HTMLElement;

afterEach(cleanup);
beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  validateTicket.mockReset();
  markTicketUsed.mockReset();
});

/*
  Spec 026 FR-016b. The door has ONE error slot, the code field. It used to read
  `fieldErrors.code` and the message and nothing else, so a refusal filed under
  any other name — with the message dropped for having field errors at all —
  left the door unchanged, as if the press had done nothing.
*/
describe("TicketGate — a refused check", () => {
  it("puts a refusal of the code under the code field", async () => {
    validateTicket.mockResolvedValue({
      status: "error",
      code: 400001,
      fieldErrors: { code: "Ticket codes are ten characters." },
    });

    await check("ABC");

    expect(await within(codeField()).findByRole("alert")).toHaveTextContent(
      "Ticket codes are ten characters.",
    );
    // Placed, so said once: nothing repeats it in a toast below the scanner.
    expect(
      screen.getAllByText("Ticket codes are ten characters."),
    ).toHaveLength(1);
  });

  // FR-016b, amended 2026-09-24: what the code field cannot carry is TOASTED
  // rather than shown in an alert below the scanner.
  it("toasts what the field cannot carry", async () => {
    validateTicket.mockResolvedValue({
      status: "error",
      code: 400001,
      message: "Some fields are missing or invalid.",
      fieldErrors: { ticket_code: "This ticket belongs to another event." },
    });

    await check("ABC234DEFG");

    expect(
      await screen.findByText("Some fields are missing or invalid."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("This ticket belongs to another event."),
    ).toBeInTheDocument();
    expect(within(codeField()).queryByRole("alert")).toBeNull();
  });
});
