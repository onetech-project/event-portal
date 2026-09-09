import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const replace = mock();
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace, push: mock() }),
  useSearchParams: () => new URLSearchParams(),
}));

const admitTicket = mock();
mock.module("@/services/gate/admit-ticket", () => ({
  admitTicket: (...args: unknown[]) => admitTicket(...args),
}));

const { AdmissionPanel } = await import("./admission-panel");

const ACTIVE = {
  ticket_code: "ABC234DEFG",
  status: "ACTIVE",
  attendee_name: "Budi Santoso",
  event_name: "Jazz Night",
  ticket_type_name: "Regular",
  used_at: null,
  admissible: true,
};

afterEach(cleanup);
beforeEach(() => {
  replace.mockReset();
  admitTicket.mockReset().mockResolvedValue({ status: "success" });
});

describe("AdmissionPanel", () => {
  /**
   * The whole reason the read and the write are separate. Rendering this panel
   * must not admit anybody — otherwise a refresh admits a holder nobody
   * scanned.
   */
  it("admits nobody until the button is pressed", () => {
    render(<AdmissionPanel ticket={ACTIVE} />);

    expect(admitTicket).not.toHaveBeenCalled();
    expect(screen.getByText("Ready to admit")).toBeInTheDocument();
  });

  it("admits on the press and says so", async () => {
    render(<AdmissionPanel ticket={ACTIVE} />);

    await userEvent.click(
      screen.getByRole("button", { name: /admit visitor/i }),
    );

    await waitFor(() =>
      expect(screen.getByText("Already admitted")).toBeInTheDocument(),
    );
    expect(admitTicket).toHaveBeenCalledWith("ABC234DEFG");
  });

  /**
   * FR-143. A ticket passed back over a fence and one scanned twice by mistake
   * look identical without the time.
   */
  it("names when an already-used ticket was used", () => {
    render(
      <AdmissionPanel
        ticket={{
          ...ACTIVE,
          status: "USED",
          admissible: false,
          used_at: "2026-09-02T09:14:00+07:00",
        }}
      />,
    );

    expect(screen.getByText("Already admitted")).toBeInTheDocument();
    expect(screen.getByText(/already used at/i)).toBeInTheDocument();
    // No admit button — pressing it could only be refused.
    expect(screen.queryByRole("button", { name: /admit visitor/i })).toBeNull();
  });

  it("offers no admission for a revoked ticket", () => {
    render(
      <AdmissionPanel
        ticket={{ ...ACTIVE, status: "REVOKED", admissible: false }}
      />,
    );

    expect(screen.getByText("Not valid")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /admit visitor/i })).toBeNull();
  });

  /**
   * `admissible` is the SERVER's answer. A ticket for tomorrow is ACTIVE and
   * still not admissible today, and a screen that re-derived the rule would
   * offer a button the API then refuses.
   */
  it("trusts the server about a ticket outside its window", () => {
    render(<AdmissionPanel ticket={{ ...ACTIVE, admissible: false }} />);

    expect(screen.getByText(/not admissible right now/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /admit visitor/i })).toBeNull();
  });

  it("shows the API's refusal rather than claiming success", async () => {
    admitTicket.mockResolvedValue({
      status: "error",
      message:
        "This ticket has already been used, at 2026-09-02T09:14:00+07:00.",
    });
    render(<AdmissionPanel ticket={ACTIVE} />);

    await userEvent.click(
      screen.getByRole("button", { name: /admit visitor/i }),
    );

    await waitFor(() =>
      expect(screen.getByText(/already been used/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText("Already admitted")).toBeNull();
  });

  it("returns to the scanner for the next visitor", async () => {
    render(
      <AdmissionPanel
        ticket={{ ...ACTIVE, status: "USED", admissible: false }}
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: /scan the next ticket/i }),
    );

    expect(replace).toHaveBeenCalledWith("/gate-keeper/scan");
  });
});
