import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const refresh = mock();
const adjustBalance = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh, push: mock(), replace: mock() }),
  usePathname: () => "/admin/ledger",
}));

mock.module("@/services/admin/ledger", () => ({
  adjustBalance: (...args: unknown[]) => adjustBalance(...args),
  proofsForEntry: mock(),
}));

const { AdjustDialog } = await import("./adjust-dialog");

beforeEach(() => {
  refresh.mockReset();
  adjustBalance.mockReset().mockResolvedValue({ status: "success" });
});

afterEach(cleanup);

const open = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Adjust a balance" }));
  return user;
};

describe("AdjustDialog", () => {
  it("submits the target, the signed delta and the reason", async () => {
    render(<AdjustDialog />);
    const user = await open();

    await user.type(
      await screen.findByLabelText(/Visitor email/),
      "ada@example.com",
    );
    await user.type(screen.getByLabelText(/Points/), "-20");
    await user.type(screen.getByLabelText(/Reason/), "Mis-keyed");
    await user.click(screen.getByRole("button", { name: "Adjust" }));

    await waitFor(() =>
      expect(adjustBalance).toHaveBeenCalledWith({
        email: "ada@example.com",
        delta: "-20",
        reason: "Mis-keyed",
      }),
    );
  });

  /**
   * FR-110: no cap, either direction, no approval.
   *
   * A client-side limit would refuse exactly the case corrections exist for —
   * an award mis-keyed by two orders of magnitude. The safeguard is
   * accountability instead: the entry names its author.
   */
  it("accepts any magnitude, in either direction", async () => {
    render(<AdjustDialog />);
    const user = await open();

    await user.type(
      await screen.findByLabelText(/Visitor email/),
      "ada@example.com",
    );
    await user.type(screen.getByLabelText(/Points/), "-1000000");

    expect(screen.getByRole("button", { name: "Adjust" })).toBeEnabled();
  });

  // A zero adjustment writes an entry that changes nothing: noise in an audit
  // trail rather than a correction.
  it("refuses a zero adjustment", async () => {
    render(<AdjustDialog />);
    const user = await open();

    await user.type(
      await screen.findByLabelText(/Visitor email/),
      "ada@example.com",
    );
    await user.type(screen.getByLabelText(/Points/), "0");

    expect(screen.getByText(/changes nothing/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adjust" })).toBeDisabled();
  });

  it("refuses something that is not a number", async () => {
    render(<AdjustDialog />);
    const user = await open();

    await user.type(
      await screen.findByLabelText(/Visitor email/),
      "ada@example.com",
    );
    await user.type(screen.getByLabelText(/Points/), "lots");

    expect(screen.getByText(/positive or negative/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adjust" })).toBeDisabled();
  });

  // FR-112: it never edits the movement it corrects, and the dialog says so —
  // an admin expecting an edit would look for the original to have changed.
  it("says it writes a new entry rather than editing one", async () => {
    render(<AdjustDialog />);
    await open();

    expect(
      await screen.findByText(/never edits the movement it corrects/),
    ).toBeInTheDocument();
  });

  it("carries a pre-filled email through from the filter", async () => {
    render(<AdjustDialog email="ada@example.com" />);
    await open();

    expect(await screen.findByLabelText(/Visitor email/)).toHaveValue(
      "ada@example.com",
    );
  });

  it("puts a no-ticket refusal against the email", async () => {
    adjustBalance.mockResolvedValue({
      status: "error",
      fieldErrors: { email: "no ticket at this event" },
    });
    render(<AdjustDialog email="nobody@example.com" />);
    const user = await open();

    await user.type(await screen.findByLabelText(/Points/), "5");
    await user.click(screen.getByRole("button", { name: "Adjust" }));

    expect(
      await screen.findByText("no ticket at this event"),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  // The reason is optional (FR-111), so it must not be sent as an empty string
  // that would be stored and displayed as a blank note.
  it("omits an empty reason rather than sending one", async () => {
    render(<AdjustDialog email="ada@example.com" />);
    const user = await open();

    await user.type(await screen.findByLabelText(/Points/), "5");
    await user.click(screen.getByRole("button", { name: "Adjust" }));

    await waitFor(() =>
      expect(adjustBalance.mock.calls[0][0].reason).toBeUndefined(),
    );
  });
});
