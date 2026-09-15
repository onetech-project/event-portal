import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Page } from "@/types/common/paging";
import type { StaffRow, TenantSale } from "@/types/points/admin";

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), replace: mock(), push: mock() }),
  usePathname: () => "/admin/tenants/t1",
  useSearchParams: () => new URLSearchParams(),
}));

const { TenantDetailTabs } = await import("./tenant-detail-tabs");

afterEach(cleanup);

function page<T>(items: T[]): Page<T> {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
  };
}

const sales = page<TenantSale>([
  {
    id: "s1",
    entry_id: "e1",
    created_at: "2026-09-04T10:00:00Z",
    amount: "320000.00",
    points: "250",
    email: "ada@example.com",
    username: "jive_04812345",
    has_receipt: true,
  },
]);
const staff = page<StaffRow>([
  {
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
  },
]);

describe("TenantDetailTabs", () => {
  it("opens on Overview", async () => {
    render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );

    expect(await screen.findByText("jive_04812345")).toBeInTheDocument();
  });

  it("switches to the team roster", async () => {
    render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );

    await userEvent.click(screen.getByRole("tab", { name: /team/i }));

    expect(await screen.findByText("Budi Santoso")).toBeInTheDocument();
  });

  it("colours the ACTIVE tab with the BRAND (FR-148, FR-166)", async () => {
    /*
      `text-primary`, not a literal colour, and that is the whole mechanism.

      On staff surfaces `--primary` resolves to the app's brand by default and to
      the event's own `brand_primary_color` when it has one — `brandStyleSheet`
      redeclares the token on `body`. So one class carries both halves of "brand
      by default, the event's brand if available", exactly as the sidebar's
      current row does.

      BOTH chains are asserted, because the dark one is the one that bites. The
      staff theme is dark by DEFAULT, so a `dark:data-active:text-foreground`
      left behind would outrank an unprefixed `data-active:text-primary` on every
      screen anyone actually sees — the same shape as the sidebar bug, where a
      vendored rule survived because the caller styled a different variant chain.
    */
    render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );

    /*
      SCOPED BY VARIANT since 2026-09-10, and this test is what caught the change.

      The rule used to be unscoped — `data-active:text-primary` on every trigger.
      Restyling the `default` variant for Point Management needed a DIFFERENT
      active label there (a light one on a raised pill), so both rules now name
      the variant they belong to via the list's `data-variant`.

      These assertions read the scoped forms deliberately. Matching the bare
      substring would pass whether or not the rule still belongs to `line`, which
      is exactly the regression worth catching: an unscoped rule repaints two
      screens nobody was looking at, and both go on rendering and passing.
    */
    expect(screen.getByRole("tablist")).toHaveAttribute("data-variant", "line");

    const classes = screen.getByRole("tab", { name: /overview/i }).className;

    expect(classes).toContain(
      "group-data-[variant=line]/tabs-list:data-active:text-primary",
    );
    expect(classes).toContain(
      "dark:group-data-[variant=line]/tabs-list:data-active:text-primary",
    );

    // The default variant's pill label must never reach this variant. Asserted
    // on the SCOPED form: the bare substring now appears legitimately, inside
    // the `[variant=default]` rule that sits on the same element and cannot
    // match here.
    expect(classes).not.toContain(
      "dark:data-active:text-foreground dark:data-active:text-primary",
    );
  });

  it("offers no staff controls on the team tab (FR-182)", async () => {
    /*
      View only. Every staff account is administered in one place, so the roster
      carries no create, reset or deactivate — only a link to the surface that
      does. The component this replaced (`StaffManager`) carried all three, so a
      change that swaps it back has to fail here.
    */
    render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );
    await userEvent.click(screen.getByRole("tab", { name: /team/i }));

    const panel = await screen.findByRole("tabpanel");
    expect(within(panel).queryByRole("button", { name: /reset/i })).toBeNull();
    expect(
      within(panel).queryByRole("button", { name: /deactivate/i }),
    ).toBeNull();
    expect(
      within(panel).queryByRole("button", { name: /add|create/i }),
    ).toBeNull();
  });

  it("offers no way to create or administer a cashier (FR-182)", async () => {
    /*
     * This REPLACED a test asserting a link to `/admin/tenants/:id/users`.
     *
     * That page was deleted on 2026-09-04, and the link with it — a link to a
     * removed route is a 404 an admin finds by clicking, which the old test
     * would have gone on passing through, because it only ever checked the
     * href attribute and never that anything answered it.
     *
     * What is pinned now is the guarantee that survives: the roster is
     * READ-ONLY. Creating a cashier belongs to `/admin/user-management`. If
     * someone reinstates a link here, this fails.
     */
    render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );
    await userEvent.click(screen.getByRole("tab", { name: /team/i }));

    expect(
      screen.queryByRole("link", { name: /manage cashiers/i }),
    ).not.toBeInTheDocument();
    for (const control of [
      /add/i,
      /create/i,
      /reset password/i,
      /deactivate/i,
    ]) {
      expect(screen.queryByRole("button", { name: control })).toBeNull();
    }
  });

  it("shows a per-sale amount but never an aggregate (FR-090, FR-122)", async () => {
    /*
      THIS TEST WAS INVERTED, DELIBERATELY, AND THE HALF THAT MATTERS SURVIVED.

      It asserted no money appeared on either tab, which held FR-090 as it stood
      at Constitution v7.0.0: no API returned the transaction amount and no
      screen displayed it. Principle XI reached v8.0.0 on 2026-09-04 and admits
      exactly one reader — this one — so the first half is now wrong and the
      Overview MUST show each sale's own figure.

      What is unchanged, and is the whole of what still keeps merchant takings
      invisible, is the SECOND half: no revenue, no total, no average, nowhere.
      Deleting this test along with the rule it half-tested would have quietly
      dropped that guarantee too, so it is narrowed rather than removed.
    */
    const { container } = render(
      <TenantDetailTabs query="" tenantID="t1" sales={sales} staff={staff} />,
    );

    // The permitted reader: this row's own amount.
    expect(screen.getByText(/320\.000/)).toBeInTheDocument();

    // Still forbidden, on both tabs: anything summed over money.
    expect(container.textContent).not.toMatch(/revenue|total spent|takings/i);
    await userEvent.click(screen.getByRole("tab", { name: /team/i }));
    expect(container.textContent).not.toMatch(/revenue|total spent|takings/i);
    expect(container.textContent).not.toMatch(/Rp/);
  });
});
