import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { StaffRow } from "@/types/points/admin";

/*
  The tables render `ServerDataTable` now (FR-183), whose pager and search read
  the address. jsdom has no app router, so without this every render throws
  "invariant expected app router to be mounted".
*/
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock(), push: mock(), refresh: mock() }),
  usePathname: () => "/admin/tenants/t1",
  useSearchParams: () => new URLSearchParams(),
}));

const { TenantStaffTable } = await import("./tenant-staff-table");

/** One page, as the API serves it — the shape `ServerDataTable` takes (FR-183). */
function page<T>(items: T[]): Page<T> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

afterEach(cleanup);

const member = (over: Partial<StaffRow> = {}): StaffRow => ({
  id: "u1",
  username: "budi_884201",
  email: "budi@example.com",
  // FR-191 added these to the roster row. The staff tables here render
  // none of them, but the type is shared with the user-management list.
  assignment: "Kopi Kita",
  last_login_at: null,
  event_id: null,
  event_name: "",
  can_edit: true,
  can_delete: true,
  phone: "+60 12-345 6789",
  display_name: "Budi Santoso",
  role_id: 1,
  role_name: "TENANT_USER",
  is_active: true,
  tenant_id: "t1",
  booth_id: null,
  ...over,
});

describe("TenantStaffTable", () => {
  it("shows the staff member and their contact details", async () => {
    render(<TenantStaffTable staff={page([member()])} />);

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Budi Santoso")).toBeInTheDocument();
    expect(within(table).getByText("budi@example.com")).toBeInTheDocument();
    expect(within(table).getByText("+60 12-345 6789")).toBeInTheDocument();
    // The sign-in username is deliberately NOT here — see the column test below.
    expect(within(table).queryByText("budi_884201")).toBeNull();
  });

  it("is VIEW ONLY — no create, no reset, no deactivate (FR-182)", async () => {
    /*
      The rule this pins.

      Every staff account is administered in one place, and this is a roster.
      The component it replaced (`StaffManager`) carries reset-password and
      deactivate buttons, so a future change that swaps it back in — or helpfully
      adds one control "just here" — has to fail this first.
    */
    render(<TenantStaffTable staff={page([member()])} />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const table = await screen.findByRole("table");
    expect(table.textContent).not.toMatch(/reset/i);
    expect(table.textContent).not.toMatch(/deactivate$/i);
  });

  it("marks an inactive account without offering to change it", async () => {
    render(<TenantStaffTable staff={page([member({ is_active: false })])} />);

    expect(await screen.findByText(/deactivated/i)).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows an unset contact detail as absent, not as a blank cell", async () => {
    // FR-181: both are optional and every account predating the column has
    // neither. "Nobody recorded one" is a fact; an empty cell reads as a
    // rendering fault.
    render(
      <TenantStaffTable staff={page([member({ email: "", phone: "" })])} />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getAllByLabelText("not recorded")).toHaveLength(2);
  });

  it("draws the three columns the design draws, and no username", async () => {
    /*
      THREE COLUMNS, and the dropped one is the point (clarified 2026-09-04).

      This asserted four and named the `Username` column, guarding a real
      hazard: a staff member signs in with a USERNAME (A-19), so labelling it
      "email" would tell an admin to hand out something that will not work.

      The column is gone rather than relabelled — a roster says who is on the
      team, and the login handle is not part of that answer. The hazard is gone
      with it, and what remains asserted is that no column here invites the
      confusion: three columns exactly, `Email` meaning the contact address.
      The handle is administered at `/admin/user-management` (FR-182).
    */
    render(<TenantStaffTable staff={page([member()])} />);

    const table = await screen.findByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual(["Staff member", "Email", "Phone number"]);
  });

  it("says something useful when the tenant has no cashiers", () => {
    render(<TenantStaffTable staff={page([])} />);

    expect(screen.getByText(/no cashiers yet/i)).toBeInTheDocument();
    // The TABLE stays and the message sits in it — `DataTable`'s convention,
    // and the better one: the column headers remain visible, so a reader can
    // see what would have been there. Only the data rows are absent.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });
});
