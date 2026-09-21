import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PackageAdminView } from "@/types/ticket/package";

let packages: PackageAdminView[] = [];

// The workspace is read from the ADDRESS, not handed down as a prop, so the
// path this table is displayed at is what picks the API route it reads through.
const pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/admin/useAdminEventPackages", () => ({
  useAdminEventPackages: () => ({ data: packages }),
}));

const { PackagesTable } = await import("./packages-table");

afterEach(() => {
  cleanup();
  packages = [];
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

function table(props: Record<string, unknown> = {}) {
  render(
    <PackagesTable
      eventId="e1"
      onEdit={() => {}}
      onDelete={() => {}}
      {...props}
    />,
  );
}

/**
 * The package table (spec 027 FR-256), split out of the merged inventory table.
 */
describe("PackagesTable", () => {
  it("carries no Type column and no admission column", () => {
    // A package admits through its PARTS, so an admission window it does not
    // have is now absent rather than explained in every row.
    packages = [pkg()];
    table();

    expect(screen.queryByText("Type")).toBeNull();
    expect(screen.queryByText("Admits")).toBeNull();
    expect(screen.getByText("On sale")).toBeInTheDocument();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE COLUMNS COME FROM THE DATA, IN THIS TABLE TOO (FR-243, FR-256).
   *
   * The same assertion as the tickets table's, kept in both deliberately: the
   * split duplicated the code around this rule, and one copy quietly becoming a
   * constant is how it would be lost.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("renders a column for a status it has never heard of", () => {
    packages = [
      pkg({
        sold_by_status: [
          { status: "PAID", units: 3, holds_inventory: true },
          { status: "REFUNDED", units: 1, holds_inventory: false },
        ],
      }),
    ];
    table();

    expect(screen.getByText("REFUNDED")).toBeInTheDocument();
  });

  /** `Available` is DERIVED from the parts — `packages` has no quota column. */
  it("presents no sum of the status columns", () => {
    packages = [pkg()];
    table();

    expect(screen.queryByText(/^total/i)).toBeNull();
    expect(screen.getByText("Available")).toBeInTheDocument();
  });

  it("filters by name", () => {
    packages = [pkg(), pkg({ id: "p-2", name: "Family" })];
    table({ search: "family" });

    expect(screen.getByText("Family")).toBeInTheDocument();
    expect(screen.queryByText("Weekend pass")).toBeNull();
  });

  it("filters by whether the package is active", () => {
    packages = [pkg(), pkg({ id: "p-2", name: "Retired", is_active: false })];
    table({ active: "no" });

    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.queryByText("Weekend pass")).toBeNull();
  });

  /**
   * The same menu the ticket table uses, adopted so two tables beside each
   * other do not offer the same two actions in two different shapes.
   */
  it("offers edit and delete inside a menu named for its row", async () => {
    packages = [pkg()];
    const onEdit = vi.fn(() => {});
    const onDelete = vi.fn(() => {});
    table({ onEdit, onDelete });

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Weekend pass" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Edit/ }));
    expect(onEdit).toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Weekend pass" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    expect(onDelete).toHaveBeenCalled();
  });

  /** A package has no registration page, so there is no link to copy. */
  it("offers no Copy link, because a package has no registration page", async () => {
    packages = [pkg()];
    table();

    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Weekend pass" }),
    );
    await screen.findByRole("menuitem", { name: /Edit/ });

    expect(
      screen.queryAllByRole("menuitem", { name: /Copy link/ }).length,
    ).toBe(0);
  });
});
