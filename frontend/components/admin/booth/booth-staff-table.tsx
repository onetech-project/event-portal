"use client";

import { createColumnHelper } from "@tanstack/react-table";

import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import type { Page } from "@/types/common/paging";
import type { StaffRow } from "@/types/points/admin";

/**
 * A booth's Team & Access tab (spec 027 FR-182, FR-188).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * VIEW ONLY. NO CREATE, NO RESET, NO DEACTIVATE, AND NO LINK TO ONE.
 *
 * Every staff account is administered in one place — `/admin/user-management`
 * (FR-182) — and this is a roster. The tenant roster reached that shape on
 * 2026-09-04; the booth caught up on 2026-09-07, when the standalone
 * `/admin/booths/[id]/users` page was DELETED. That page was the last console
 * route that could create a staff account, and its removal orphaned
 * `components/admin/staff/booth-staff.tsx`, `tenant-staff.tsx` and
 * `staff-manager.tsx`, all three of which went with it.
 *
 * So this is deliberately NOT `StaffManager`. It is not a slimmed-down copy of
 * it either: `StaffManager` carried the create, reset-password and deactivate
 * controls FR-182 forbids on a roster, and it no longer exists in the tree to
 * be re-wired. The API endpoint behind the deleted page — `POST
 * /admin/booths/:id/users` — DOES still exist, and is how the acceptance suite
 * arranges a game master. The capability is gone from the console, not from the
 * system.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * THE COLUMN LABELLED "EMAIL" IS NOT THE SIGN-IN NAME. A game master signs in
 * with a USERNAME; `email` is a reachable-at address and is NEVER a
 * credential (A-19). Labelling the sign-in identifier "email" would tell an
 * admin to hand out something that will not work — so the handle is not on this
 * screen at all, exactly as on the tenant roster.
 */
export function BoothStaffTable({
  staff,
}: Readonly<{ staff: Page<StaffRow> }>) {
  return (
    <ServerDataTable
      columns={columns}
      page={staff}
      /*
        TITLE AND DESCRIPTION, AND NO SEARCH.

        The design draws no search box on this tab, and a roster of one booth's
        game masters is short enough not to need one. Its absence is why the
        header is built here rather than shared: `ServerDataTable` owns the
        table and the pager, and every screen brings its own header (FR-183).

        THE DESCRIPTION IS NOT THE TENANT ONE. The tenant table says "Super
        admin controls for tenant staff passwords and active sessions", which
        would be wrong here twice over: FR-188 strikes the design's "Super Admin
        view" framing — this is the event Admin's workspace — and there are no
        password or session controls on a roster to describe. What is left is
        the honest sentence: who these people are and what they can sign in to.
      */
      header={
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Team &amp; dashboard access
          </h2>
          <p className="pt-1 text-sm text-muted-foreground">
            The game masters who can sign in and award points at this booth.
          </p>
        </div>
      }
      emptyContent="No game masters yet. Game masters are created in user management."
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
    THREE COLUMNS, AND NO `username`.

    FR-188 names them: staff member, email, phone number. The sign-in handle is
    absent for the reason the tenant roster dropped it on 2026-09-04 — a roster
    says who is on the team, and the login handle is not part of that answer.
    This screen could not act on it either way; it stays visible where accounts
    are actually administered, `/admin/user-management` (FR-182).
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
