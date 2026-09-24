import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { PackageAdminView } from "@/types/ticket/package";

let packages: PackageAdminView[] = [];

// Mutable: the workspace is read from the ADDRESS, not handed down as a prop.
let pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/admin/useAdminEventPackages", () => ({
  useAdminEventPackages: () => ({ data: packages }),
}));
vi.mock("@/hooks/admin/useAdminEventTicketTypes", () => ({
  useAdminEventTicketTypes: () => ({ data: [] }),
}));
vi.mock("@/components/shared/event-detail/package-form-dialog", () => ({
  PackageFormDialog: ({ open }: { open: boolean }) =>
    open ? <div>package form</div> : null,
}));
const deletePackage = vi.fn(async () => ({ status: "success" }) as never);
vi.mock("@/services/ticket/save-package", () => ({ deletePackage }));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));

const { PackagesPanel } = await import("./packages-panel");

// Sonner's queue is module-global and outlives `cleanup`.
beforeEach(() => {
  toast.dismiss();
});

afterEach(() => {
  cleanup();
  packages = [];
  deletePackage.mockClear();
  pathname = "/super-admin/events/e1";
});

function pkg(over: Partial<PackageAdminView> = {}) {
  return {
    id: "p-1",
    event_id: "e1",
    name: "Weekend pass",
    description: null,
    price: "800000.00",
    sales_start: "2026-09-01T00:00:00Z",
    sales_end: "2026-09-19T00:00:00Z",
    is_active: true,
    available_units: 12,
    components: [],
    sold_by_status: [{ status: "PAID", units: 3, holds_inventory: true }],
    ...over,
  } as PackageAdminView;
}

const event = {
  id: "e1",
  name: "Jazz Fest",
  start_date: "2026-09-20T00:00:00Z",
  end_date: "2026-09-30T00:00:00Z",
  ticket_types: [],
} as never;

/** Opens a package row's menu and picks Delete — the icon buttons became a menu. */
async function openDelete() {
  fireEvent.click(
    screen.getByRole("button", { name: "Actions for Weekend pass" }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
}

describe("PackagesPanel", () => {
  it("offers a create control", () => {
    render(<PackagesPanel event={event} />);
    expect(
      screen.getByRole("button", { name: /new package/i }),
    ).toBeInTheDocument();
  });

  /**
   * NEITHER TICKET WARNING BELONGS HERE, and asserting the absence is the point.
   *
   * The stranded-ticket notice is about admission windows, which a package has
   * none of. The drift notice is about remaining quota being overwritten, and
   * `packages` carries no quota column (FR-249). Copying either here would be a
   * warning that can never fire — and copying warnings is exactly what a split
   * invites.
   */
  it("shows neither of the tickets panel's warnings", () => {
    packages = [pkg()];
    render(<PackagesPanel event={event} />);

    expect(screen.queryByText(/days the event no longer runs/i)).toBeNull();
    expect(screen.queryByText(/these figures changed/i)).toBeNull();
  });

  it("asks before deleting, naming the row", async () => {
    packages = [pkg()];
    render(<PackagesPanel event={event} />);

    await openDelete();

    expect(screen.getByText(/delete this package\?/i)).toBeInTheDocument();
    expect(deletePackage).not.toHaveBeenCalled();
  });

  it("toasts the API's own refusal rather than a generic message", async () => {
    packages = [pkg()];
    deletePackage.mockResolvedValueOnce({
      status: "error",
      message: "Orders reference this package.",
    } as never);

    render(
      <>
        <PackagesPanel event={event} />
        <Toaster />
      </>,
    );
    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    expect(
      await screen.findByText("Orders reference this package."),
    ).toBeInTheDocument();
  });

  /**
   * FR-016b, amended 2026-09-24: a refusal that arrives as field errors is
   * still shown. A delete renders no field, so every sentence belongs in the
   * toast.
   */
  it("shows a refusal's field errors in a toast, which it has no field to put them on", async () => {
    packages = [pkg()];
    deletePackage.mockResolvedValueOnce({
      status: "error",
      fieldErrors: { id: "That package has already been deleted." },
    } as never);

    render(
      <>
        <PackagesPanel event={event} />
        <Toaster />
      </>,
    );
    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    const sentence = await screen.findByText(
      "That package has already been deleted.",
    );
    expect(sentence.closest("[data-sonner-toast]")).not.toBeNull();
  });

  it("passes its workspace to the delete", async () => {
    // Displayed at an Admin address, so the delete goes to the Admin API.
    pathname = "/admin/event";
    packages = [pkg()];
    render(<PackagesPanel event={event} />);

    await openDelete();
    fireEvent.click(screen.getByRole("button", { name: /yes, delete it/i }));

    await Promise.resolve();
    expect(deletePackage).toHaveBeenCalledWith("e1", "p-1", "admin");
  });
});
