import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";

import type { TicketScan } from "@/types/points/tenant";

import { VisitorCard } from "./visitor-card";

const SCAN: TicketScan = {
  ticket_id: "6d1f0f0e-0000-4000-8000-000000000001",
  ticket_code: "ABC234DEFG",
  visitor_name: "Budi Santoso",
  email: "budi@example.com",
  email_is_placeholder: false,
  min_transaction_amount: "10000",
};

afterEach(cleanup);

describe("VisitorCard", () => {
  it("shows the visitor and the ticket (FR-077)", () => {
    render(<VisitorCard scan={SCAN} />);

    expect(screen.getByText("Budi Santoso")).toBeInTheDocument();
    expect(screen.getByText("ABC234DEFG")).toBeInTheDocument();
  });

  /**
   * A till stands in front of a queue.
   *
   * An address printed at eye level is disclosed to whoever is next in line,
   * and the cashier does not need it to take the money — only to answer "is
   * this the right account?" when asked. Hence the explicit control FR-077
   * requires, rather than a smaller font.
   */
  it("keeps the email behind an explicit control", async () => {
    const user = userEvent.setup();
    render(<VisitorCard scan={SCAN} />);

    expect(screen.queryByText("budi@example.com")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show email" }));

    expect(screen.getByText("budi@example.com")).toBeInTheDocument();
  });

  /**
   * The placeholder is a REAL-LOOKING address the API generates so points
   * always have a key (`ticket-<id>@ticket.invalid`). Rendering it would have a
   * cashier read it back to a visitor as if it were theirs.
   */
  it("says there is no email rather than showing the placeholder", async () => {
    const user = userEvent.setup();
    render(
      <VisitorCard
        scan={{
          ...SCAN,
          email: "ticket-6d1f0f0e@ticket.invalid",
          email_is_placeholder: true,
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Show email" }));

    expect(screen.getByText(/No email registered/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("ticket.invalid");
  });
});
