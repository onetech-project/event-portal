"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { StatusAlert } from "@/components/ui/feedback";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { SearchParamSelect } from "@/components/super-admin/admin/search-param-select";
import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_LABELS,
  ROLE_SUPER_ADMIN,
  ROLE_TENANT,
} from "@/lib/admin/roles";
import { cn } from "@/lib/utils";
import type { UserScope } from "@/services/admin/staff";
import type { RoleCount, StaffPage, StaffRow } from "@/types/points/admin";

import { CreateUserWizard } from "./create-user-wizard";
import { DeleteUserDialog } from "./delete-user-dialog";
import { EditUserDialog } from "./edit-user-dialog";
import { EventFilter } from "@/components/shared/event-filter";
import { OrganisationFilter } from "./organisation-filter";
import { RoleIcon } from "./role-visuals";
import { columnsFor } from "./roster-columns";

/**
 * User management — the ONE place a staff account is made (spec 027 FR-182).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE SURFACE, TWO PERMISSION SETS — NEVER TWO IMPLEMENTATIONS (FR-191).
 *
 * `scope` is the whole difference, and it is deliberately small:
 *
 *   * an event Admin's list is confined to their own event (FR-044), carries NO
 *     event column and no event filter, and shows three cards;
 *   * a Super Admin's spans every event (FR-043), carries the EVENT column and
 *     leads its filter row with the event (FR-202), and shows a fourth card for
 *     Super Admins — who belong to no event at all (FR-005), so their count
 *     never moves when the event filter does.
 *
 * FR-036's five sign-in screens are the precedent: things that differ by one
 * sentence share a component, or they drift on the parts that must not.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function UserManagement({
  scope,
  staff,
  query,
  status,
  tenant,
  booth,
  event,
}: Readonly<{
  scope: UserScope;
  staff: StaffPage;
  query: string;
  /**
   * The current filters, from the address. UNDEFINED when absent, never the
   * empty string: `SearchParamSelect` falls back to its "all" sentinel only on a
   * nullish value, so `""` would leave the trigger showing nothing at all.
   */
  status: string | undefined;
  tenant: string | undefined;
  booth: string | undefined;
  event?: string | undefined;
}>) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [deleting, setDeleting] = useState<StaffRow | null>(null);
  const superAdmin = scope === "super-admin";

  // The list is a server component read, so re-running it is what shows the
  // change — there is no client query here to invalidate.
  const done = () => {
    setCreating(false);
    setEditing(null);
    setDeleting(null);
    setMessage(null);
    router.refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-[-0.5px] text-foreground">
            User management
          </h1>
          <p className="pt-1 text-sm text-muted-foreground">
            Dashboard users, roles, and permission control
          </p>
        </div>
        <Button type="button" onClick={() => setCreating(true)}>
          <Plus aria-hidden className="size-4" />
          Add user
        </Button>
      </div>

      {message ? <StatusAlert>{message}</StatusAlert> : null}

      <CreateUserWizard
        open={creating}
        scope={scope}
        onCreated={done}
        onCancel={() => setCreating(false)}
      />

      {/*
        `key` REMOUNTS the dialog per subject, which is what makes its fields
        fill. It is mounted permanently — `user === null` is what closes it — so
        without this its `useState` initialisers run once against `null` and the
        form opens empty for every account after the first.

        The cost is the exit animation: changing the key removes the element
        rather than letting it animate out. Correct-and-abrupt beats
        animated-and-blank.
      */}
      <EditUserDialog
        key={editing?.id ?? "closed"}
        user={editing}
        scope={scope}
        onSaved={(password) => {
          /*
            NO PASSWORD ON THE PAGE AFTER A SAVE (spec 028 research Decision 36,
            flagged for review).

            A banner here used to repeat the committed password — "copy it now,
            it will not be shown again". Since FR-196's 2026-09-15 revision the
            dialog will not save a password until it has been TAKEN, so the
            banner repeated a credential the admin already held, and left it
            rendered until they navigated away. The create wizard retired its
            equivalent screen for the same reason (FR-210): the account is named,
            the credential is not.

            The username is read BEFORE `done()` clears `editing`.
          */
          const username = editing?.username;
          done();
          if (password && username) {
            toast.success("Password changed", {
              description: `${username} must sign in with the new password.`,
            });
          }
        }}
        onCancel={() => setEditing(null)}
        onFailed={setMessage}
      />

      <DeleteUserDialog
        user={deleting}
        scope={scope}
        onDeleted={done}
        onCancel={() => setDeleting(null)}
        onFailed={setMessage}
      />

      <RoleCards counts={staff.role_counts} superAdmin={superAdmin} />

      <Card className="bg-background">
        <CardContent>
          <ServerDataTable
            columns={columnsFor(superAdmin, setEditing, setDeleting)}
            page={staff}
            header={
              <div className="flex flex-wrap items-center gap-3">
                {filterRow({
                  superAdmin,
                  query,
                  status,
                  tenant,
                  booth,
                  event,
                  rows: staff.items,
                }).map((filter) => (
                  <div
                    key={filter.key}
                    data-filter={filter.key}
                    /*
                        The search PREFERS 16rem and grows; the filters keep
                        their natural width. `flex-1` alone gives the search a
                        0% basis, so it is the first thing crushed and the row
                        never reaches the width at which it would wrap — every
                        control stays on one line, each too narrow to read.
                      */
                    className={
                      filter.key === "search"
                        ? "min-w-0 flex-1 basis-64"
                        : // FULL WIDTH ON A PHONE, natural width above it. Once
                          // the row wraps, a control sized to its own text
                          // leaves a ragged column of differently-sized
                          // triggers down the left of the screen.
                          "w-full sm:w-auto"
                    }
                  >
                    {filter.control}
                  </div>
                ))}
              </div>
            }
            emptyContent="No users yet. Add the first account for this event."
          />
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * The per-role ACTIVE-ACCOUNT cards above the table (FR-191, FR-202).
 *
 * `is_active AND deleted_at IS NULL` is enforced in SQL, so a deactivated
 * account is excluded and a deleted one is counted nowhere. The two states are
 * easy to conflate, which is why the count is the server's and not derived from
 * the page of rows on screen — a page is 20 rows, not the population.
 *
 * THE ORDER IS THE DESIGN'S, NOT THE SERVER'S (node 2210-4079). It reads widest
 * authority first — Super Admin, Admin, Tenant, Game Master — so the row is
 * driven by `CARD_ORDER` here rather than by whatever sequence `role_counts`
 * happens to arrive in. Ordering by the response would make the layout depend on
 * an ORDER BY nobody reading this file can see.
 */
function RoleCards({
  counts,
  superAdmin,
}: Readonly<{ counts: RoleCount[]; superAdmin: boolean }>) {
  /*
    EVERY card in the set, ALWAYS — a role with no accounts shows 0 rather than
    vanishing (direction of 2026-09-08).

    The server counts with a `GROUP BY`, so a role nobody holds returns NO ROW at
    all. Rendering only what came back made "this event has hired no gate
    keepers" and "this deployment has no such role" the same picture, and the
    first is a fact an admin needs while the second is not their business. The
    set is fixed here and the counts are looked up into it.

    The NAME is the canonical one (FR-039), not the server's, for the same reason
    the ids are: a card must be able to render before any account exists to name
    it, and `ROLE_LABELS` is where that name already lives.
  */
  const shown = CARD_ORDER.filter(
    (roleID) => superAdmin || roleID !== ROLE_SUPER_ADMIN,
  ).map((roleID) => ({
    roleID,
    label: ROLE_LABELS[roleID] ?? "",
    accounts:
      counts.find((card) => card.role_id === roleID)?.active_accounts ?? 0,
  }));

  return (
    <div
      data-slot="role-cards"
      className={cn(
        "grid gap-4 sm:grid-cols-2",
        // DYNAMIC, not a fixed four. A Super Admin sees five cards and an Admin
        // four, so a hardcoded `lg:grid-cols-4` left the Super Admin's fifth
        // alone on a second row — a layout that looks like a bug in the data.
        superAdmin
          ? "lg:grid-cols-3 xl:grid-cols-5"
          : "md:grid-cols-3 lg:grid-cols-4",
      )}
    >
      {shown.map((card) => (
        // `bg-card` rather than `bg-background`: the design gives these a
        // surface of their own against the page, and the two tokens are the
        // same colour in the light theme, which is how the wrong one survived.
        <Card key={card.roleID} className="bg-card">
          <CardContent className="space-y-2">
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <RoleIcon roleID={card.roleID} tile />
              <span className="min-w-0 truncate">{card.label}</span>
            </span>
            <p className="text-3xl font-bold tabular-nums">{card.accounts}</p>
            <p className="text-xs text-muted-foreground">active accounts</p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/**
 * The card set, in the design's order — widest authority first (FR-202).
 *
 * GATE KEEPER joined on 2026-09-08. It was absent while the drawing was read as
 * the whole set; FR-182 makes this the only place an account is made, so a role
 * creatable here with no card was the one role whose population the roster could
 * not report.
 */
const CARD_ORDER = [
  ROLE_SUPER_ADMIN,
  ROLE_ADMIN,
  ROLE_TENANT,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
];

/**
 * The filter row, IN ORDER (FR-202).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *   an Admin's:       search | booth | tenant | status
 *   a Super Admin's:  search | event | booth | tenant | status
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A LIST rather than markup, because the order IS the requirement and a JSX
 * block with a conditional in the middle of it states that order twice — once
 * for each surface — in a form no test can read back. Here the two orders are
 * one expression, and `data-filter` puts them in the DOM for the assertion.
 *
 * `event` leads because the row reads narrow-then-refine. That is presentation
 * and nothing more: FR-203 makes booth and tenant searchable across every event,
 * so NONE of the three is ever disabled and the reader may start anywhere.
 *
 * The ROLE filter is deliberately gone. It was the fourth control here until the
 * direction of 2026-09-08 replaced it with the two organisation filters — role
 * is already a column and a card, and an admin looking for a person knows where
 * they work, not which of five role names the system files them under.
 */
function filterRow({
  superAdmin,
  query,
  status,
  tenant,
  booth,
  event,
  rows,
}: {
  superAdmin: boolean;
  query: string;
  status: string | undefined;
  tenant: string | undefined;
  booth: string | undefined;
  event: string | undefined;
  rows: StaffRow[];
}): { key: string; control: ReactNode }[] {
  return [
    {
      key: "search",
      /*
        Searches the FULL NAME and the EMAIL, and says so (FR-191).

        Deliberately NOT the username, even though FR-194 makes it a typed,
        displayed column: the searched set is a product decision, and the
        placeholder has to keep naming it, because a box that silently declines
        to match what an admin typed is worse than one that never offered.
      */
      control: (
        <SearchParamInput
          name="query"
          placeholder="Search users by name or email"
          value={query}
        />
      ),
    },
    ...(superAdmin
      ? [
          {
            key: "event",
            // The roster's organisation filters name tenants and booths
            // belonging to the chosen event, so they cannot survive a change
            // of event. The lists beside it pass nothing (FR-202).
            control: (
              <EventFilter
                value={event}
                alsoClears={["tenant_id", "booth_id"]}
              />
            ),
          },
        ]
      : []),
    {
      key: "booth",
      control: (
        <OrganisationFilter
          kind="booths"
          value={booth}
          eventID={event}
          superAdmin={superAdmin}
          selectedLabel={assignmentName(rows, "booth_id", booth)}
        />
      ),
    },
    {
      key: "tenant",
      control: (
        <OrganisationFilter
          kind="tenants"
          value={tenant}
          eventID={event}
          superAdmin={superAdmin}
          selectedLabel={assignmentName(rows, "tenant_id", tenant)}
        />
      ),
    },
    {
      key: "status",
      /*
        Absent means ALL. Defaulting to Active would make an account vanish from
        the page an admin lands on the moment it is deactivated, reappearing only
        if they noticed a filter they never set.

        A SELECT, reverted from tabs on 2026-09-08 (FR-202). Design node 2210-4079
        draws tabs and no longer governs THIS control — a later pass reconciling
        the roster against that node must not put them back. The card surface,
        their order and their icons still come from it.

        What the reversal gives up is stated here because nothing on the screen
        states it any more: a soft-deleted account (FR-192) appears under NONE of
        these options. Tabs showed all three states at once, so the absence of a
        fourth was visible; a select shows one and hides the rest. FR-192 is
        unchanged and still enforced where it always was — the server excludes
        deleted rows from every filter — but the control no longer says so, and no
        helper text replaces it.
      */
      control: (
        <SearchParamSelect
          name="status"
          value={status}
          allLabel="All users"
          options={[
            { value: "active", label: "Active" },
            { value: "inactive", label: "Inactive" },
          ]}
        />
      ),
    },
  ];
}

/**
 * The chosen organisation's NAME, if a row on screen happens to carry it.
 *
 * The options are searched rather than prefetched (FR-198), so a filter restored
 * from the address usually names something the picker has not loaded — and the
 * rows it filtered to are the one place the name is already present. When the
 * filtered page is empty there is no name to find, and the filter says
 * "Selected tenant" rather than a UUID.
 */
function assignmentName(
  rows: StaffRow[],
  column: "tenant_id" | "booth_id",
  id: string | undefined,
): string | undefined {
  if (!id) return undefined;
  return rows.find((row) => row[column] === id)?.assignment || undefined;
}
