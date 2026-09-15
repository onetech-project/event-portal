import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { FeeAdminView } from "@/types/payment/fee";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/admin/event",
  useSearchParams: () => new URLSearchParams(),
}));

const { FeeFormDialog } = await import("./fee-form-dialog");

afterEach(cleanup);

function fee(over: Partial<FeeAdminView> = {}): FeeAdminView {
  return {
    id: "fee-1",
    name: "Service fee",
    fee_type: "PERCENT",
    value: "5.00",
    position: 1,
    is_active: true,
    scope: "EVENT",
    event_id: "e-1",
    editable: true,
    created_at: null,
    updated_at: null,
    ...over,
  };
}

const surface = { workspace: "admin" } as const;

/**
 * One dialog for both modes, decided by whether a record was passed — the same
 * contract as `TicketFormDialog` and `PackageFormDialog` (FR-246, FR-248,
 * FR-257). Both renders below come from the SAME import.
 */
describe("FeeFormDialog", () => {
  it("creates when given no record", () => {
    render(<FeeFormDialog surface={surface} open onClose={() => {}} />);

    expect(screen.getByText("Create fee")).toBeInTheDocument();
  });

  it("edits when given one, titled for it", () => {
    render(
      <FeeFormDialog fee={fee()} surface={surface} open onClose={() => {}} />,
    );

    // By the dialog's ACCESSIBLE NAME, not by text: the heading appears twice
    // in the DOM on purpose — once visually from `FeeForm`'s own card, once
    // visually-hidden so the dialog itself is named. A text query matches both.
    expect(
      screen.getByRole("dialog", { name: "Edit Service fee" }),
    ).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <FeeFormDialog surface={surface} open={false} onClose={() => {}} />,
    );

    expect(container.textContent).toBe("");
  });

  /**
   * The FORM is reused rather than reimplemented: every rule it renders — which
   * types exist, what a percent means, which scope it writes — is the same rule
   * whether it sits in a dialog or on the platform-fees page.
   */
  it("renders the shared fee form's fields", () => {
    render(
      <FeeFormDialog fee={fee()} surface={surface} open onClose={() => {}} />,
    );

    expect(screen.getByLabelText(/name/i)).toHaveValue("Service fee");
  });
});
