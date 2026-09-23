"use client";

import { Search } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { useAdminOrganisationOptions } from "@/hooks/admin/useAdminOrganisationOptions";
import {
  ROLE_LABELS,
  ROLE_TENANT,
  creatableRoles,
  needsAssignment,
} from "@/lib/admin/roles";
import { cn } from "@/lib/utils";

import { EventCombobox } from "@/components/shared/event-combobox";
import { RoleIcon, roleVisual } from "./role-visuals";
import { WizardField } from "./wizard-field";

/**
 * The Role & Access step (design nodes 1432-12785, 1432-14465; spec 027 FR-190,
 * FR-195, FR-198).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * CHIPS AND A LIST, NOT TWO DROPDOWNS.
 *
 * Both controls were `Select`-shaped until 2026-09-08, which the design does not
 * draw and which cost more than it looked like:
 *
 *   * the ROLE is a row of pressable chips carrying that role's icon and colour
 *     (FR-202). Five roles is a small enough set to show whole, and showing them
 *     whole is what lets the colour mean something — a reader sees amber beside
 *     Game Master here and recognises it on the roster's cards.
 *   * the ORGANISATION is a search box over a list of rows, each naming the
 *     organisation over its CODE. Two shops on one event may trade under
 *     near-identical names, and a control showing only names could not be used
 *     to choose between them.
 *
 * THE DATA RULE IS UNCHANGED. Options still load lazily and search on the SERVER
 * (FR-198), through the same hook the roster's filters use. Only the control
 * changed; a list that prefetched everything would still stop offering the
 * organisation being looked for, on exactly the events large enough to need it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The second control appears only when the role has somewhere to go. Gate Keeper
 * and Admin are held on the EVENT (FR-005), so they reveal none — a booth picker
 * shown to a Gate Keeper has no correct answer.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT IS ASKED HERE, ON TOP, AND IT GATES THE ROLES (FR-207).
 *
 * A Super Admin is bound to no event (FR-005), so one has to be named before an
 * account can be placed. It was a whole WIZARD STEP of its own until 2026-09-08;
 * it is now a dropdown above the role chips, and the chips are DISABLED until it
 * is answered.
 *
 * Same question, one screen earlier — and it puts the answer beside what it
 * governs. The tenant and booth options belong to the chosen event (FR-199), so
 * a reader who changes their mind about the event can see, without navigating,
 * what that change resets.
 *
 * The EDIT dialog renders this too, and its own copy of the picker is gone. An
 * existing account already names an event, so nothing is disabled there — the
 * gate only bites where there is genuinely no answer yet.
 *
 * An event Admin sees none of this. Their role names exactly one event (FR-044),
 * so the question has a single possible answer and the API takes it from the
 * session.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `eventID` scopes the organisation search: an Admin passes none and the API
 * takes theirs from the session (FR-044); a Super Admin passes the one chosen
 * above (FR-199).
 */
export function RoleAssignmentFields({
  superAdmin,
  roleID,
  tenantID,
  boothID,
  eventID,
  onEvent,
  onRole,
  onTenant,
  onBooth,
  error,
}: Readonly<{
  superAdmin: boolean;
  roleID: number | null;
  tenantID: string;
  boothID: string;
  /** The Super Admin's chosen event. Absent on an Admin's surface (FR-044). */
  eventID?: string;
  /** Set by the Super Admin's picker above the roles; reports id AND name. */
  onEvent?: (id: string, name: string) => void;
  onRole: (roleID: number) => void;
  /**
   * The chosen organisation's id AND its name. The name is passed back because
   * the Confirm step must show it (design node 1439-818) and this component owns
   * the only list that knows it — the caller holds an id and nothing else.
   */
  onTenant: (id: string, name: string) => void;
  onBooth: (id: string, name: string) => void;
  error?: string;
}>) {
  const [search, setSearch] = useState("");

  /*
    The roles are LOCKED until the event is named (FR-207). Locked rather than
    hidden: a reader has to be able to see what they will be choosing from, and
    a control that appears out of nowhere reads as a bug in the form.
  */
  const locked = superAdmin && !eventID;

  const tenantChosen = roleID === ROLE_TENANT;
  const kind = tenantChosen ? "tenants" : "booths";
  const chosenID = tenantChosen ? tenantID : boothID;

  // `enabled` is what keeps it lazy: no request until a role that NEEDS an
  // organisation is chosen. It does not wait on an event — FR-203 makes an
  // unscoped search answerable, and each row names its event.
  const options = useAdminOrganisationOptions({
    kind,
    search,
    eventID,
    superAdmin,
    enabled: needsAssignment(roleID),
  });

  return (
    <>
      {superAdmin ? (
        <WizardField label="Event" required group>
          <EventCombobox
            value={eventID ?? ""}
            onChange={(id, name) => onEvent?.(id, name)}
            /*
              FULL WIDTH, unlike the roster's event FILTER, which is the same
              control. This one is a field: it sits in the dialog's single
              column under a full width label, above full width inputs, and the
              filter bar's 10rem cap left it a stub that truncated event names
              the dialog had room to show whole.
            */
            fullWidth
          />
        </WizardField>
      ) : null}

      <WizardField label="System role" required error={error} group>
        {/*
          A GRID, not a wrapping row. Four chips in a `flex-wrap` packed 3 + 1,
          stranding Admin alone on a second line; two columns give the Super
          Admin's four a clean 2 x 2 and an Admin's three a single row of three.
          One column on a phone, where two would truncate the longer names.
        */}
        <div
          className={cn(
            "grid gap-3",
            superAdmin ? "sm:grid-cols-2" : "sm:grid-cols-3",
          )}
        >
          {creatableRoles(superAdmin).map((id) => {
            const chosen = id === roleID;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={chosen}
                disabled={locked}
                onClick={() => onRole(id)}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium",
                  chosen
                    ? roleVisual(id)?.chosen
                    : "border-input text-muted-foreground hover:bg-accent",
                  locked &&
                    "cursor-not-allowed opacity-50 hover:bg-transparent",
                )}
              >
                <RoleIcon roleID={id} />
                <span className="min-w-0 truncate">{ROLE_LABELS[id]}</span>
              </button>
            );
          })}
        </div>
        {locked ? (
          <p className="text-xs text-muted-foreground">
            Choose an event first — a role is held on one.
          </p>
        ) : null}
      </WizardField>

      {needsAssignment(roleID) ? (
        <WizardField
          label={tenantChosen ? "Select tenant" : "Select booth"}
          required
          group
        >
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tenantChosen ? "Search Tenants…" : "Search Booths…"}
              aria-label={tenantChosen ? "Search Tenants" : "Search Booths"}
              className="pl-9"
            />
          </div>

          {/*
            The list PAGES as the reader scrolls (FR-208): within 32px of the
            bottom, ask for the next ten. A threshold rather than an exact
            equality, because a fractional scrollTop on a zoomed display never
            lands on the bottom and the list would simply stop loading.
          */}
          <div
            className="mt-2 max-h-56 space-y-2 overflow-y-auto"
            onScroll={(e) => {
              if (!options.hasMore || options.loadingMore) return;
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 32) {
                options.loadMore();
              }
            }}
          >
            {/*
              Loading and empty are DIFFERENT states and say so. A list rendering
              "no matches" while its request is still in flight tells the reader
              their organisation does not exist.
            */}
            {options.isPending ||
            (options.isFetching && !options.loadingMore) ? (
              <p className="p-3 text-sm text-muted-foreground">Searching…</p>
            ) : options.options.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No {kind} match that search.
              </p>
            ) : (
              options.options.map((option) => {
                const chosen = option.id === chosenID;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() =>
                      tenantChosen
                        ? onTenant(option.id, option.name)
                        : onBooth(option.id, option.name)
                    }
                    className={cn(
                      "flex w-full flex-col items-start gap-0.5 rounded-lg border px-3 py-2.5 text-left",
                      chosen
                        ? roleVisual(roleID)?.chosen
                        : "border-input hover:bg-accent",
                    )}
                  >
                    <span className="text-sm font-medium">{option.name}</span>
                    {/*
                      The CODE, under the name, as the design draws it. Rendered
                      only when there is one — an options endpoint that stopped
                      sending it should show a name, not the word "undefined".
                    */}
                    {option.code ? (
                      <span className="text-xs text-muted-foreground">
                        {option.code}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}

            {/* Said out loud, so a reader knows whether they have hit the end. */}
            {options.hasMore && options.options.length > 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                {options.loadingMore ? "Loading more…" : "Scroll for more"}
              </p>
            ) : null}
          </div>
        </WizardField>
      ) : null}
    </>
  );
}
