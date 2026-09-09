import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import type { LedgerEntry } from "@/types/points/admin";

const proofsForEntry = mock();

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  usePathname: () => "/admin/ledger",
}));

mock.module("@/services/admin/ledger", () => ({
  proofsForEntry: (...args: unknown[]) => proofsForEntry(...args),
  adjustBalance: mock(),
}));

const { LedgerTable } = await import("./ledger-table");

const SALE: LedgerEntry = {
  id: "e-1",
  email: "ada@example.com",
  source: "TENANT_SALE",
  delta: "20",
  balance_after: "120",
  reason: "",
  created_by: "Budi",
  created_at: "2026-09-02T10:00:00Z",
  tenant_name: "Kopi Kita",
  booth_name: "",
  applied_step_amount: "10000",
  applied_points_per_step: "10",
  has_proof: true,
};

const ADJUSTMENT: LedgerEntry = {
  ...SALE,
  id: "e-2",
  source: "ADMIN_ADJUSTMENT",
  delta: "-20",
  balance_after: "100",
  reason: "Mis-keyed at the till",
  tenant_name: "",
  applied_step_amount: null,
  applied_points_per_step: null,
  has_proof: false,
};

beforeEach(() => {
  proofsForEntry.mockReset().mockResolvedValue({
    status: "success",
    proofs: [
      {
        id: "p-1",
        url: "https://store.example/proof.jpg",
        content_type: "image/jpeg",
        expires_in_seconds: 300,
      },
    ],
  });
});

afterEach(cleanup);

describe("LedgerTable", () => {
  it("shows the movement, the balance after it, and who made it", () => {
    render(<LedgerTable entries={[SALE]} />);

    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("+20")).toBeInTheDocument();
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByText("Budi")).toBeInTheDocument();
    expect(screen.getByText(/Kopi Kita/)).toBeInTheDocument();
  });

  /**
   * FR-090, asserted as an ABSENCE where a screen would read it.
   *
   * The amount was discarded before the transaction row existed, so a dispute
   * is settled by the proof image rather than by arithmetic against a stored
   * sum (A-28). This is the surface where a well-meant "Rp50.000" would appear.
   */
  it("shows no monetary figure at all", () => {
    render(<LedgerTable entries={[SALE, ADJUSTMENT]} />);

    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\bRp\b/);
    expect(text).not.toMatch(/revenue/i);
    expect(text).not.toMatch(/amount paid/i);
  });

  /**
   * FR-104. Without the rule in force, the arithmetic stops being checkable the
   * moment an admin edits the configuration — which is exactly when someone
   * asks why they got what they got.
   */
  it("shows the rule a computed figure was produced under", () => {
    render(<LedgerTable entries={[SALE]} />);

    expect(screen.getByText(/10 per 10000/)).toBeInTheDocument();
  });

  // An award and an adjustment apply no per-amount rule, so claiming one would
  // describe an arithmetic that never happened.
  it("shows no rule for an adjustment", () => {
    render(<LedgerTable entries={[ADJUSTMENT]} />);
    expect(screen.queryByText(/Rule applied/)).toBeNull();
  });

  it("shows an adjustment's reason (FR-111)", () => {
    render(<LedgerTable entries={[ADJUSTMENT]} />);
    expect(screen.getByText("Mis-keyed at the till")).toBeInTheDocument();
  });

  /**
   * A presigned read is short-lived by design, so it is minted WHEN THE ADMIN
   * ASKS — one per row on load would issue dozens that expire before anyone
   * clicks.
   */
  it("fetches a proof only when asked, and says the link expires", async () => {
    const user = userEvent.setup();
    render(<LedgerTable entries={[SALE]} />);

    expect(proofsForEntry).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: /Show the payment proof/ }),
    );

    await waitFor(() => expect(proofsForEntry).toHaveBeenCalledWith("e-1"));
    expect(
      await screen.findByRole("link", { name: /Open the payment proof/ }),
    ).toBeInTheDocument();
    // Said out loud: a link that silently stops working reads as a broken page.
    expect(screen.getByText(/expires in a few minutes/)).toBeInTheDocument();
  });

  // A booth award and an adjustment have no transaction and therefore no proof.
  // Offering one would put a dead control on the screen.
  it("offers no proof for a movement that has none", () => {
    render(<LedgerTable entries={[ADJUSTMENT]} />);
    expect(screen.queryByRole("button", { name: /payment proof/ })).toBeNull();
  });

  it("reports a failed proof read without losing the movement", async () => {
    const user = userEvent.setup();
    proofsForEntry.mockResolvedValue({
      status: "error",
      message: "Stored documents cannot be read right now.",
    });
    render(<LedgerTable entries={[SALE]} />);

    await user.click(
      screen.getByRole("button", { name: /Show the payment proof/ }),
    );

    expect(
      await screen.findByText("Stored documents cannot be read right now."),
    ).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
  });

  it("says so when nothing matches the filters", () => {
    render(<LedgerTable entries={[]} />);
    expect(screen.getByText(/No movements match/)).toBeInTheDocument();
  });
});
