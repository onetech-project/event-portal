import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const refresh = mock();
const setLeaderboardWindow = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh, push: mock(), replace: mock() }),
}));

mock.module("@/services/admin/leaderboard", () => ({
  setLeaderboardWindow: (...args: unknown[]) => setLeaderboardWindow(...args),
}));

const { EventTimeDialog } = await import("./event-time-dialog");

beforeEach(() => {
  refresh.mockReset();
  setLeaderboardWindow.mockReset().mockResolvedValue({ status: "success" });
});
afterEach(cleanup);

/** Opens the dialog, which is what the header button is for. */
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /set event time/i }));
  return screen.findByRole("form", { name: /leaderboard duration/i });
}

describe("EventTimeDialog", () => {
  it("stays shut until the header button is pressed", () => {
    render(<EventTimeDialog from={null} to={null} />);

    expect(screen.queryByRole("form", { name: /duration/i })).toBeNull();
  });

  it("sets the duration", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from="2026-09-01T09:00:00Z" to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(setLeaderboardWindow).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
  });

  /**
   * An empty bound is a real SETTING — the all-time ranking — not a field left
   * blank, so it is sent as null rather than being rejected or omitted.
   */
  it("sends null for a bound left empty", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(setLeaderboardWindow).toHaveBeenCalledWith({ from: null, to: null });
  });

  /**
   * Refused BEFORE submitting. A window whose end precedes its start counts
   * nothing, and the API's rejection would arrive after the dialog closed.
   */
  it("refuses a backwards duration without asking the server", async () => {
    const user = userEvent.setup();
    render(
      <EventTimeDialog from="2026-09-10T09:00:00Z" to="2026-09-01T09:00:00Z" />,
    );
    await open(user);

    expect(
      screen.getByText(/end must come after the start/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save changes/i }),
    ).toBeDisabled();
    expect(setLeaderboardWindow).not.toHaveBeenCalled();
  });

  /**
   * FR-131's whole point, said where the admin is about to act.
   *
   * An admin who believes this edits scores will not touch it mid-event — which
   * is exactly when it is safe to, because it only decides which entries are
   * COUNTED.
   */
  it("says that changing the duration moves no points", async () => {
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    expect(screen.getByText(/moves no points/i)).toBeInTheDocument();
  });

  // A refusal keeps the dialog OPEN with what was typed still in it: closing
  // over an error would lose the entry and hide the reason.
  it("keeps the dialog open and explains a refusal", async () => {
    setLeaderboardWindow.mockResolvedValue({
      status: "error",
      message: "The duration was not saved.",
    });
    const user = userEvent.setup();
    render(<EventTimeDialog from={null} to={null} />);
    await open(user);

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText(/was not saved/i)).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});
