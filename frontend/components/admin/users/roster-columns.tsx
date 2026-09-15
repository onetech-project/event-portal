"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { EllipsisVertical, Pencil, UserX } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { cn } from "@/lib/utils";
import type { StaffRow } from "@/types/points/admin";

import { RoleBadge } from "./role-badge";
import { RoleIcon, roleVisual } from "./role-visuals";

/**
 * The staff roster's TABLE SHAPE (spec 027 FR-191).
 *
 * Split out of `user-management.tsx` when that file crossed the 500-line rule.
 * The seam is not arbitrary: what is left there is the SURFACE — the cards, the
 * filter row, the dialogs and the wiring between them — and what moved here is
 * what a row looks like. They change for different reasons, and the file that
 * held both changed for either.
 *
 * `Unset` stays file-local: the tenant and booth staff tables each carry their
 * own copy, which is the convention already in place. If a third caller is one
 * too many, the three move together.
 */

/**
 * A hyphen with a readable label, for a detail nobody recorded.
 *
 * Contact details are OPTIONAL (FR-181) and an assignment is absent by role
 * rather than by omission (FR-005) — both are facts worth showing, and a blank
 * cell reads as a rendering fault instead.
 *
 * A PLAIN HYPHEN, not an em dash (design node 2210-4643, 2026-09-08). The dash
 * is what the drawing shows, and the two are not interchangeable at this size: an
 * em dash reads as a rule across the cell where a hyphen reads as a value that is
 * simply absent. The `aria-label` carries the meaning either way, because neither
 * glyph announces itself usefully.
 */
function Unset() {
  return (
    <span aria-label="not recorded" className="text-muted-foreground/60">
      -
    </span>
  );
}

const column = createColumnHelper<DataTableFeatures, StaffRow>();

const identityColumns = [
  column.accessor("display_name", {
    header: "Full name",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-medium">{row.original.display_name}</span>
    ),
  }),
  column.accessor("username", {
    // The USERNAME, which is what every role now signs in with (FR-007) and
    // what the admin TYPED (FR-194). Monospaced because it is read aloud and
    // typed at a till, where an l/1 confusion costs a support call.
    header: "Username",
    enableSorting: false,
    cell: ({ row }) => (
      <span className="font-mono text-muted-foreground">
        {row.original.username}
      </span>
    ),
  }),
  column.accessor("role_name", {
    // Coloured and iconed exactly like the summary card above it (FR-205,
    // design node 2210-4643) — both read from `role-visuals.tsx`, so a reader
    // who learns "amber means Game Master" from the card finds the same amber
    // here. Keyed on the role ID, never the name: renaming a role is a display
    // change and must not alter behaviour (migration 000019).
    header: "Role",
    enableSorting: false,
    cell: ({ row }) => (
      <RoleBadge roleID={row.original.role_id} name={row.original.role_name} />
    ),
  }),
  column.accessor("assignment", {
    // The Tenant or Booth NAME only (FR-191). Absent for an Admin or a Super
    // Admin, because neither is bound to one (FR-005) — a fact about the role,
    // not a missing value, so it renders as absent rather than as a blank cell.
    //
    // The GLYPH is the role's, and so is its colour (FR-205): a Tenant's
    // assignment is a shop and a Game Master's is a booth, so the role already
    // says which kind of thing the name denotes. Only the icon is tinted — the
    // name stays in the row's own colour, as the design draws it, because two
    // coloured things in one cell compete rather than inform.
    header: "Assignment",
    enableSorting: false,
    cell: ({ row }) =>
      row.original.assignment ? (
        <span data-slot="assignment" className="flex items-center gap-2">
          {/*
            TINTED EXPLICITLY. `RoleIcon` without `tile` inherits its colour from
            whatever contains it — right inside the role pill, wrong in a table
            cell, where it inherited the row's grey and shipped colourless.
          */}
          <RoleIcon
            roleID={row.original.role_id}
            className={cn("shrink-0", roleVisual(row.original.role_id)?.text)}
          />
          <span className="min-w-0 truncate">{row.original.assignment}</span>
        </span>
      ) : (
        <Unset />
      ),
  }),
];

const contactColumns = [
  column.accessor("email", {
    header: "Email",
    enableSorting: false,
    cell: ({ row }) => row.original.email || <Unset />,
  }),
  column.accessor("phone", {
    header: "Phone number",
    enableSorting: false,
    cell: ({ row }) => row.original.phone || <Unset />,
  }),
  column.accessor("last_login_at", {
    // Reads `users.last_login_at`, stamped at sign-in — NOT `sessions`
    // (FR-191). Session rows are swept on expiry and cleared by every reset,
    // move and delete, so a session-derived column is blank in normal use.
    //
    // Absent means "has never signed in", which every freshly created account
    // is.
    header: "Last active",
    enableSorting: false,
    cell: ({ row }) =>
      row.original.last_login_at ? (
        <span className="text-muted-foreground">
          {new Date(row.original.last_login_at).toLocaleString()}
        </span>
      ) : (
        <Unset />
      ),
  }),
  column.accessor("is_active", {
    header: "Status",
    enableSorting: false,
    cell: ({ row }) =>
      row.original.is_active ? (
        <Badge variant="success">Active</Badge>
      ) : (
        <Badge variant="destructive">Inactive</Badge>
      ),
  }),
];

/**
 * The columns, with the EVENT one only on the Super Admin's surface — the ONE
 * structural difference between the two renderings (FR-191). An ADMIN row names
 * the event its role is held on; a SUPER ADMIN row names none.
 *
 * The row actions come last and read `can_edit` / `can_delete` from the SERVER
 * (FR-189, FR-197). They are drawn unavailable rather than hidden: an admin who
 * cannot see the control cannot tell it apart from one that has not loaded, and
 * hiding it would not enforce anything anyway (Principle X).
 */
export function columnsFor(
  superAdmin: boolean,
  onEdit: (row: StaffRow) => void,
  onDelete: (row: StaffRow) => void,
) {
  return column.columns([
    ...identityColumns,
    ...(superAdmin
      ? [
          column.accessor("event_name", {
            header: "Event",
            enableSorting: false,
            cell: ({ row }) => row.original.event_name || <Unset />,
          }),
        ]
      : []),
    ...contactColumns,
    column.display({
      id: "actions",
      header: "",
      /*
        FROZEN, so the controls stay reachable through a sideways scroll.

        This roster carries more columns than a narrow window fits — a Super
        Admin's adds the event, and every row has a role, an assignment and two
        contact columns — and the actions are the first thing to scroll out of
        reach. `meta.frozen` is the shared shell's mechanism (FR-257) rather than
        per-table CSS, which is what a new table silently does not get.
      */
      meta: { frozen: true },
      /*
        ── ONE MENU, NOT TWO ICON BUTTONS ──
        A kebab costs a click to reveal what was already visible, which is why
        packages and fees keep their icon pairs. It earns the click here for two
        reasons the other tables do not have: DELETE IS DESTRUCTIVE and reads as
        such in a menu, where it can carry the word and the colour rather than an
        icon an admin has to recognise; and both actions are frequently REFUSED —
        an event Admin may not touch another Admin, and nobody may delete
        themselves — so the row would otherwise show two disabled buttons with no
        room to say why.
      */
      cell: ({ row }) => (
        <span className="flex items-center justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(props) => (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Actions for ${row.original.username}`}
                  {...props}
                >
                  <EllipsisVertical aria-hidden className="size-4" />
                </Button>
              )}
            />
            <DropdownMenuContent align="end">
              {/*
                DISABLED RATHER THAN ABSENT, both of them. `can_edit` and
                `can_delete` come from the SERVER (FR-191): an item that vanished
                would leave an admin wondering whether the account is special or
                the console is broken, and a menu that could be empty is a
                control that does nothing when pressed.

                Absence from markup is presentation in any case — the API refuses
                these independently, which is where the rule actually lives.
              */}
              <DropdownMenuItem
                disabled={!row.original.can_edit}
                onClick={() => onEdit(row.original)}
              >
                <Pencil aria-hidden className="size-4" />
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                disabled={!row.original.can_delete}
                onClick={() => onDelete(row.original)}
              >
                <UserX aria-hidden className="size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      ),
    }),
  ]);
}
