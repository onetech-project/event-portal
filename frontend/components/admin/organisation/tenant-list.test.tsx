import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { TenantRow } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  // The table's search and pager read the address too (FR-183). Mocking only
  // `useRouter` throws "Export named 'usePathname' not found" as an UNHANDLED
  // error between tests rather than a test failure, which is why it does not
  // show up in a `(fail)` grep.
  usePathname: () => "/admin/tenants",
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("@/services/admin/organisation", () => ({ saveTenant: mock() }));

/** One page, as the API serves it — the shape `ServerDataTable` takes (FR-183). */
function page(items: TenantRow[]): Page<TenantRow> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

const { TenantList } = await import("./tenant-list");

afterEach(cleanup);

const tenant = (over: Partial<TenantRow> = {}): TenantRow => ({
  id: "t1",
  name: "VapeMaster MY",
  code: "vapemaster",
  is_active: true,
  staff_count: 3,
  points: "4250",
  ...over,
});

describe("TenantList", () => {
  it("shows a tenant's identity and a way in", async () => {
    render(
      <TenantList tenants={page([tenant()])} query="" status={undefined} />,
    );

    const table = await screen.findByRole("table");
    // TWICE, deliberately: once in the cell, and once inside the link as
    // screen-reader-only text. Eight "View" links that all announce themselves
    // as just "View" are eight identical links to a screen reader, so each one
    // names its tenant.
    expect(within(table).getAllByText("VapeMaster MY")).toHaveLength(2);
    expect(within(table).getByText("vapemaster")).toBeInTheDocument();
    expect(
      within(table).getByRole("link", { name: /view vapemaster my/i }),
    ).toHaveAttribute("href", "/admin/tenants/t1");
  });

  it("shows NO summary figure — no points, no scan count (FR-180)", async () => {
    /*
      The rule this pins, and the reason it is a test rather than a comment.

      The design carried a TOTAL VISITOR SCANNED column and the previous version
      of this screen showed accumulated points. Removing both is what lets
      FR-090 ("no screen may display the amount") and FR-122 ("points only")
      stand unamended — so a future change that helpfully adds a total back has
      to fail here first.

      The fixture's points are 4250 and staff_count is 3: both are in the data
      handed to this component, so their absence is a rendering decision rather
      than a fixture that happens not to have them.
    */
    render(
      <TenantList tenants={page([tenant()])} query="" status={undefined} />,
    );

    const table = await screen.findByRole("table");
    expect(within(table).queryByText("4250")).toBeNull();
    expect(within(table).queryByText("4,250")).toBeNull();
    expect(table.textContent).not.toMatch(/points/i);
    expect(table.textContent).not.toMatch(/scanned/i);
    expect(table.textContent).not.toMatch(/revenue/i);
  });

  it("offers a status filter beside the search, defaulting to all", async () => {
    /*
      FR-183. The DEFAULT is the assertion that matters: filtering narrows from
      everything. An "active only" default would make a tenant vanish from the
      page an admin lands on the moment it is deactivated, reappearing only if
      they noticed a filter they never set.
    */
    render(
      <TenantList tenants={page([tenant()])} query="" status={undefined} />,
    );

    /*
      By ROLE, not by label. Two things answer to /status/i on this screen: the
      trigger's accessible name — derived from the `status` parameter, since the
      filter draws no visible label — and the table's Status COLUMN HEADER,
      which is itself evidence the filter and the badge column belong together.
      A label query matches both and reports an ambiguity that is not a defect.
    */
    const filter = await screen.findByRole("combobox", { name: /status/i });

    /*
      This used to assert only that NEITHER status word appears, on the stated
      grounds that "Base UI resolves a `SelectValue` to its item's label in a
      browser" and that happy-dom was what rendered the raw sentinel here. That
      was WRONG, twice over: Base UI renders the raw value everywhere unless it
      is handed a function, and the sentinel showing through was the defect
      itself rather than the environment. The trigger now reads the all-label,
      so the words an operator actually sees are what this checks.
    */
    expect(filter).toHaveTextContent("All statuses");
    expect(filter).not.toHaveTextContent(/\bactive\b/i);
    expect(filter).not.toHaveTextContent(/\binactive\b/i);
  });

  it("shows the filter the address asked for", async () => {
    render(
      <TenantList tenants={page([tenant()])} query="" status="inactive" />,
    );

    expect(
      await screen.findByRole("combobox", { name: /status/i }),
    ).toHaveTextContent(/inactive/i);
  });

  it("badges every tenant's status, in BOTH directions (FR-183)", async () => {
    /*
      This asserted a "(deactivated)" suffix beside the name, which said nothing
      at all for an active tenant — a list of healthy merchants carried no
      status information, and "active" was indistinguishable from "the column
      failed to render". Both states are now badged, so the column is readable
      down its length, which is how a list is actually used.
    */
    const { rerender } = render(
      <TenantList
        tenants={page([tenant({ is_active: false })])}
        query=""
        status=""
      />,
    );
    expect(await screen.findByText("Inactive")).toBeInTheDocument();
    expect(screen.queryByText("Active")).toBeNull();

    rerender(
      <TenantList
        tenants={page([tenant({ is_active: true })])}
        query=""
        status=""
      />,
    );
    expect(await screen.findByText("Active")).toBeInTheDocument();
    expect(screen.queryByText("Inactive")).toBeNull();
  });

  it("offers to add a tenant, and opens the form", async () => {
    render(
      <TenantList tenants={page([tenant()])} query="" status={undefined} />,
    );

    await userEvent.click(screen.getByRole("button", { name: /add tenant/i }));

    /*
      A MODAL now (node 1452-4432), and this assertion changed WITH it.

      It used to check that the "Add tenant" button stayed reachable, because
      the form opened inline beneath it. A modal deliberately makes the page
      behind INERT, so that button is now absent from the accessibility tree
      while the dialog is open — and asserting it is still there would be
      asserting the modal is broken.

      What is checked instead is the pair that matters: the dialog is open with
      its one field, and the button comes back when the dialog closes.
    */
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/tenant name/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add tenant/i })).toBeNull();

    await userEvent.click(
      within(dialog).getByRole("button", { name: /cancel/i }),
    );
    expect(
      await screen.findByRole("button", { name: /add tenant/i }),
    ).toBeInTheDocument();
  });

  it("says something useful when there are no tenants", () => {
    render(<TenantList tenants={page([])} query="" status={undefined} />);

    expect(screen.getByText(/no tenants yet/i)).toBeInTheDocument();
    // The TABLE stays and the message sits in it — `DataTable`'s convention,
    // and the better one: the column headers remain visible, so a reader can
    // see what would have been there. Only the data rows are absent.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });
});
