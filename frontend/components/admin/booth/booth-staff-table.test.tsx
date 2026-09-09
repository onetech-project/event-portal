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
  usePathname: () => "/admin/booths/b1",
  useSearchParams: () => new URLSearchParams(),
}));

const { BoothStaffTable } = await import("./booth-staff-table");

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
  id: "u2",
  username: "sari_551903",
  email: "sari@example.com",
  // FR-191 added these to the roster row. The staff tables here render
  // none of them, but the type is shared with the user-management list.
  assignment: "Ring Toss",
  last_login_at: null,
  event_id: null,
  event_name: "",
  can_edit: true,
  can_delete: true,
  phone: "+60 12-987 6543",
  display_name: "Sari Lestari",
  // The seeded label for role 2, scope BOOTH (SCHEMA.md section 16). Nothing
  // branches on it — authorization matches the route, never the role's name —
  // and this component never renders it.
  role_id: 2,
  role_name: "Game Master",
  is_active: true,
  tenant_id: null,
  booth_id: "b1",
  ...over,
});

describe("BoothStaffTable", () => {
  it("shows the game master and their contact details", async () => {
    render(<BoothStaffTable staff={page([member()])} />);

    const table = await screen.findByRole("table");
    expect(within(table).getByText("Sari Lestari")).toBeInTheDocument();
    expect(within(table).getByText("sari@example.com")).toBeInTheDocument();
    expect(within(table).getByText("+60 12-987 6543")).toBeInTheDocument();
    // The sign-in username is deliberately NOT here — see the column test below.
    expect(within(table).queryByText("sari_551903")).toBeNull();
  });

  it("is VIEW ONLY — no create, no reset, no deactivate (FR-182)", async () => {
    /*
      The rule this pins, and the reason it is pinned harder than the tenant's.

      `/admin/booths/[id]/users` was the LAST console route that could create a
      staff account, and it was deleted on 2026-09-07 along with `StaffManager`
      and its two organisation wrappers. Nothing in the tree carries those
      controls any more, which means the way they come back is somebody adding
      one "just here" rather than importing something. This has to fail first.
    */
    render(<BoothStaffTable staff={page([member()])} />);

    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const table = await screen.findByRole("table");
    expect(table.textContent).not.toMatch(/reset/i);
    expect(table.textContent).not.toMatch(/deactivate$/i);
  });

  it("offers no link to a page that would create or reset an account (FR-182)", () => {
    /*
      A roster with no buttons but a "Manage game masters" link is the same
      screen wearing a hat. FR-182 forbids the LINK as explicitly as the
      control, and `/admin/booths/b1/users` — the exact address that used to
      answer — is what a re-wiring would reach for first.
    */
    const { container } = render(<BoothStaffTable staff={page([member()])} />);

    expect(container.querySelector('a[href*="/users"]')).toBeNull();
  });

  it("marks an inactive account without offering to change it", async () => {
    render(<BoothStaffTable staff={page([member({ is_active: false })])} />);

    expect(await screen.findByText(/deactivated/i)).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows an unset contact detail as absent, not as a blank cell", async () => {
    // FR-181: both are optional and every account predating the column has
    // neither. "Nobody recorded one" is a fact; an empty cell reads as a
    // rendering fault.
    render(
      <BoothStaffTable staff={page([member({ email: "", phone: "" })])} />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).getAllByLabelText("not recorded")).toHaveLength(2);
  });

  it("draws the three columns FR-188 names, and no username", async () => {
    /*
      THREE COLUMNS, and the dropped one is the point.

      A game master signs in with a USERNAME (A-19), so a column labelling it
      "email" would tell an admin to hand out something that will not work. The
      handle is absent rather than relabelled — a roster says who is on the
      team — and what stays asserted is that no column here invites the
      confusion: three columns exactly, `Email` meaning the contact address.
    */
    render(<BoothStaffTable staff={page([member()])} />);

    const table = await screen.findByRole("table");
    const headers = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(headers).toEqual(["Staff member", "Email", "Phone number"]);
  });

  it("heads the tab with booth words and no super-admin framing (FR-188)", () => {
    /*
      Three pieces of the design's copy name a TENANT on a booth screen, and the
      "Super Admin view" framing belongs to a workspace this is not — this is
      the event Admin's. The heading text is exact because it is shared with the
      tenant tab and a reader moving between them should not have to re-read it;
      the description is what must differ, and the assertion below says how:
      not by wording taste, but by naming neither a tenant nor a super admin.
    */
    const { container } = render(<BoothStaffTable staff={page([member()])} />);

    expect(
      screen.getByRole("heading", { name: "Team & dashboard access" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The game masters who can sign in and award points at this booth.",
      ),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/tenant/i);
    expect(container.textContent).not.toMatch(/super admin/i);
  });

  it("has no search box on this tab", () => {
    // The tab draws a title and a description and nothing else. A search box
    // would be the header growing a second job; a one-booth roster is short.
    render(<BoothStaffTable staff={page([member()])} />);

    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("searchbox")).toHaveLength(0);
  });

  it("says something useful when the booth has no game masters", () => {
    render(<BoothStaffTable staff={page([])} />);

    expect(
      screen.getByText(
        "No game masters yet. Game masters are created in user management.",
      ),
    ).toBeInTheDocument();
    // The TABLE stays and the message sits in it — `DataTable`'s convention,
    // and the better one: the column headers remain visible, so a reader can
    // see what would have been there. Only the data rows are absent.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });
});
