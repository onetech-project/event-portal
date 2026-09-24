import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { TenantRow } from "@/types/points/admin";

const refresh = vi.hoisted(() => vi.fn());
type SaveResult =
  | { status: "success" }
  | {
      status: "error";
      message?: string;
      fieldErrors?: Record<string, string>;
    };
const saveTenant = vi.hoisted(() =>
  vi.fn(
    async (input: {
      id?: string;
      name: string;
      code: string;
      isActive?: boolean;
    }): Promise<SaveResult> => {
      void input;
      return { status: "success" };
    },
  ),
);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/services/admin/organisation", () => ({ saveTenant }));

const { TenantDetailHeader } = await import("./tenant-detail-header");

const tenant = (over: Partial<TenantRow> = {}): TenantRow => ({
  id: "t1",
  name: "VapeMaster MY",
  code: "vapemaster",
  is_active: true,
  staff_count: 2,
  points: "4250",
  ...over,
});

afterEach(cleanup);
beforeEach(() => {
  refresh.mockClear();
  saveTenant.mockClear();
  saveTenant.mockImplementation(async () => ({ status: "success" }));
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

describe("TenantDetailHeader", () => {
  it("names the tenant and offers a way back", () => {
    render(<TenantDetailHeader tenant={tenant()} />);

    expect(
      screen.getByRole("heading", { name: "VapeMaster MY" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /back to tenant management/i }),
    ).toHaveAttribute("href", "/admin/tenants");
  });

  it("shows NO summary figure beside the name (FR-180)", () => {
    // The design carried "Total Scanned" and "Revenue Generated" cards here.
    // Both are gone, which is what lets FR-090 and FR-122 stand unamended — and
    // the fixture carries points so their absence is a decision, not a gap.
    const { container } = render(<TenantDetailHeader tenant={tenant()} />);

    expect(container.textContent).not.toContain("4250");
    expect(container.textContent).not.toMatch(/revenue|scanned|Rp/i);
  });

  it("ASKS BEFORE deactivating, and sends no code (FR-183, FR-180)", async () => {
    /*
      Two changes, both deliberate.

      It used to deactivate on the first click. Deactivating revokes every
      cashier's access mid-event, so it now asks (node 1197-3095) — and this
      asserts that pressing the control alone changes NOTHING, which is the
      whole value of a confirmation.

      And it used to resend the code. The code is generated and read-only now,
      so a control that changes status must not carry one.
    */
    render(<TenantDetailHeader tenant={tenant()} />);

    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    expect(saveTenant).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    await waitFor(() => expect(saveTenant).toHaveBeenCalled());
    const sent = saveTenant.mock.calls[0][0] as Record<string, unknown>;
    expect(sent).toMatchObject({ id: "t1", isActive: false });
    expect(sent.code).toBeUndefined();
  });

  it("says DEACTIVATE, never delete — nothing is removed", async () => {
    /*
      The design titles this dialog "Delete Tenant?" with a "Yes, Delete"
      button. `tenants` is ON DELETE RESTRICT and a merchant with sales keeps
      them, so those words would promise an erasure that never happens and the
      tenant would still be listed afterwards. The layout is the design's; the
      words are the system's.
    */
    render(<TenantDetailHeader tenant={tenant()} />);
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/deactivate tenant\?/i),
    ).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/delete/i);
  });

  it("abandons the deactivation when the dialog is cancelled", async () => {
    render(<TenantDetailHeader tenant={tenant()} />);
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );

    expect(saveTenant).not.toHaveBeenCalled();
  });

  it("ASKS BEFORE reactivating too, and REVERSES an earlier decision (FR-185)", async () => {
    /*
      This test used to assert the opposite: that reactivating took effect on
      the first click, on the stated grounds that it was the harmless direction
      and that confirming a safe action trains people to click through an unsafe
      one. That reasoning still holds — for actions that undo themselves by
      doing nothing. Reactivation is not one: it GRANTS till access to every
      cashier at that tenant, mid-event, and a merchant put back online can take
      points again immediately.

      The same control both ways, and now the same guard both ways.
    */
    render(<TenantDetailHeader tenant={tenant({ is_active: false })} />);

    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));
    expect(saveTenant).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, reactivate/i }),
    );

    await waitFor(() => expect(saveTenant).toHaveBeenCalled());
    expect(saveTenant.mock.calls[0][0]).toMatchObject({ isActive: true });
  });

  it("asks about REACTIVATING in its own words, not the deactivation's", async () => {
    /*
      One dialog component, two vocabularies. Reusing the deactivation's copy
      would tell an admin they were about to revoke the access they are in fact
      restoring — worse than no dialog, because it would be read and believed.
    */
    render(<TenantDetailHeader tenant={tenant({ is_active: false })} />);
    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/reactivate tenant\?/i),
    ).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/revokes/i);
    expect(dialog.textContent).not.toMatch(/deactivate tenant\?/i);
    // Naming the tenant is the point of the dialog: it is what a reader checks.
    expect(dialog.textContent).toMatch(/VapeMaster MY/);
  });

  it("abandons the reactivation when the dialog is cancelled", async () => {
    render(<TenantDetailHeader tenant={tenant({ is_active: false })} />);
    await userEvent.click(screen.getByRole("button", { name: /reactivate/i }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );

    expect(saveTenant).not.toHaveBeenCalled();
  });

  it("does NOT colour the Deactivate control as destructive (FR-185)", () => {
    /*
      The warning moved into the dialog, where it is read at the moment it
      matters and beside the name of the tenant it applies to. A permanently
      tinted button colours the page's resting state around an action nobody has
      taken.

      (An earlier version of this comment also argued the header's status badge
      made two red things ambiguous. That badge was removed the same day — the
      header now carries no status at all — so only the first argument survives.)
    */
    render(<TenantDetailHeader tenant={tenant()} />);

    const control = screen.getByRole("button", { name: /deactivate/i });
    expect(control.className).not.toContain("bg-destructive/10");
    expect(control.className).not.toContain("text-destructive");
    expect(control.className).toContain("bg-primary");
  });

  it("opens the edit form in place", async () => {
    render(<TenantDetailHeader tenant={tenant()} />);

    await userEvent.click(screen.getByRole("button", { name: /^edit$/i }));

    expect(await screen.findByLabelText(/name/i)).toHaveValue("VapeMaster MY");
  });

  it("toasts a refusal instead of silently doing nothing, and leaves the confirmation open (FR-016b, amended 2026-09-24)", async () => {
    saveTenant.mockImplementation(async () => ({
      status: "error",
      message: "That tenant has recorded sales.",
    }));

    render(
      <>
        <TenantDetailHeader tenant={tenant()} />
        <Toaster />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    // TOASTED, not on the page behind the still-open dialog's backdrop
    // (FR-016b, amended 2026-09-24).
    expect(await screen.findByText(/recorded sales/i)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("toasts a field error the confirmation has no input for", async () => {
    // No message beside a field map — `actionFailure` drops it — so reading
    // `message` alone showed nothing at all.
    saveTenant.mockImplementation(async () => ({
      status: "error",
      fieldErrors: { is_active: "Staff are still signed in here." },
    }));

    render(
      <>
        <TenantDetailHeader tenant={tenant()} />
        <Toaster />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: /deactivate/i }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /yes, deactivate/i }),
    );

    expect(
      await screen.findByText("Staff are still signed in here."),
    ).toBeInTheDocument();
  });
});
