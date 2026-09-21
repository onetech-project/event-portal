import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const validateTicket = vi.hoisted(() => vi.fn());
const markTicketUsed = vi.hoisted(() => vi.fn());
vi.mock("@/services/ticket/validate-ticket", () => ({
  validateTicket: (...args: unknown[]) => validateTicket(...args),
  markTicketUsed: (...args: unknown[]) => markTicketUsed(...args),
}));

const { TicketGate } = await import("./ticket-gate");

async function check(code: string) {
  const user = userEvent.setup();
  render(<TicketGate />);
  await user.type(screen.getByLabelText("Ticket code"), code);
  await user.click(screen.getByRole("button", { name: "Check ticket" }));
}

/** The label the scanner's code field is rendered inside. */
const codeField = () =>
  screen.getByText("Ticket code").closest("label") as HTMLElement;

afterEach(cleanup);
beforeEach(() => {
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
    // Placed, so said once: nothing repeats it below the scanner.
    expect(
      screen.getAllByText("Ticket codes are ten characters."),
    ).toHaveLength(1);
  });

  it("says what the field cannot carry in the alert below the scanner", async () => {
    validateTicket.mockResolvedValue({
      status: "error",
      code: 400001,
      message: "Some fields are missing or invalid.",
      fieldErrors: { ticket_code: "This ticket belongs to another event." },
    });

    await check("ABC234DEFG");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Some fields are missing or invalid.");
    expect(alert).toHaveTextContent("This ticket belongs to another event.");
    expect(within(codeField()).queryByRole("alert")).toBeNull();
  });
});
