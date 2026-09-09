"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { Page } from "@/types/common/paging";
import type { StaffRow } from "@/types/points/admin";

/**
 * A tenant's Team & Access tab (design node 1154-1137; spec 027 FR-180, FR-182).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * VIEW ONLY. NO CREATE, NO RESET, NO DEACTIVATE.
 *
 * Every staff account is administered in one place — `/admin/user-management`
 * (FR-182) — and this is a roster. The design's subtitle offers "controls for
 * tenant staff passwords and active sessions" and the table it draws has no
 * buttons; the drawing wins, because a roster that also administers accounts is
 * two screens sharing one table.
 *
 * This is deliberately NOT `StaffManager`, which carries those controls and is
 * still correct on the pages that own them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE COLUMN LABELLED "CONTACT EMAIL" IS NOT THE SIGN-IN NAME. A staff member
 * signs in with a USERNAME; `email` is a reachable-at address and is
 * NEVER a credential (A-19). Labelling the sign-in identifier "email" would
 * tell an admin to hand out something that will not work.
 */
export function TenantStaffTable({
  staff,
}: Readonly<{ staff: Page<StaffRow> }>) {
  return (
    <ServerDataTable
      columns={columns}
      page={staff}
      /*
        TITLE AND DESCRIPTION, AND NO SEARCH (node 1154-1137).

        The design draws no search box on this tab, and a roster of a single
        tenant's cashiers is short enough not to need one. Its absence is the
        clearest evidence that a shared header could not have served all three
        tenant screens (FR-183).
      */
      header={
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Team &amp; dashboard access
          </h2>
          <p className="pt-1 text-sm text-muted-foreground">
            Super admin controls for tenant staff passwords and active sessions.
          </p>
        </div>
      }
      emptyContent="No cashiers yet. Cashiers are created in user management."
    />
  );
}

const column = createColumnHelper<DataTableFeatures, StaffRow>();

/**
 * An em dash with a readable label, for a contact detail nobody recorded.
 *
 * Contact details are OPTIONAL (FR-181), and "nobody recorded one" is a fact
 * worth showing — a blank cell reads as a rendering fault.
 */
function Unset() {
  return (
    <span aria-label="not recorded" className="text-muted-foreground/60">
      —
    </span>
  );
}

const columns = column.columns([
  column.accessor("display_name", {
    header: "Staff member",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-medium">
        {row.original.display_name}
        {row.original.is_active ? null : (
          <span className="ml-2 text-xs text-muted-foreground">
            (deactivated)
          </span>
        )}
      </span>
    ),
  }),
  /*
    NO `username` COLUMN, and its absence is a decision (clarified 2026-09-04).

    The design draws three columns — staff member, email, phone — and this table
    had four. A roster's job is to say who is on the team; the login handle is
    not part of that answer, and this screen cannot act on it either way. It
    stays visible where accounts are actually administered, `/admin/user-management`
    (FR-182).
  */
  column.accessor("email", {
    header: "Email",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="text-muted-foreground">
        {row.original.email || <Unset />}
      </span>
    ),
  }),
  column.accessor("phone", {
    header: "Phone number",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="text-muted-foreground">
        {row.original.phone || <Unset />}
      </span>
    ),
  }),
]);
