"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { Button } from "@/components/ui/button";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { useFormErrors } from "@/hooks/useFormErrors";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { initialsOf } from "@/lib/points/visitor-name";
import { reverseBoothAward } from "@/services/points/reverse-booth-award";
import type { Page } from "@/types/common/paging";
import type { BoothAward } from "@/types/points/admin";

/**
 * A booth's Activity tab: every award it granted, one row each (FR-188).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING ON THIS SCREEN DELETES ANYTHING.
 *
 * The bin icon removes a row from THIS LIST and moves points; it erases no
 * record. The API appends a compensating `ADMIN_ADJUSTMENT` for minus the
 * points the award granted, and that entry NAMES the award it cancels through
 * `reverses_ledger_entry_id`. The row leaves this list because the API filters
 * out any award a reversal names — not because a row was deleted. Read the
 * ledger afterwards and both entries are still there, which is what
 * Constitution Principle XI's append-only history requires.
 *
 * And the part that surprises people: the visitor's per-ticket claim on this
 * booth's limit is NOT released. A removed award does not make that ticket
 * awardable here again this period — `booth_ticket_awards` is untouched, the
 * games-played total is unchanged, and the reversal moves points and nothing
 * else (FR-186). An admin undoing a mis-scan should expect the visitor to still
 * count as having played here.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The copy diverges from the design ON PURPOSE (FR-188). The Figma card is
 * described as a "Super Admin view of team currently interacting with this
 * tenant", which is wrong twice over: this is the event Admin's workspace, not
 * the Super Admin's, and the organisation is a BOOTH, not a tenant. It is
 * tenant-screen text left behind in a booth screen, and building it would tell
 * an admin they are looking at someone else's data.
 *
 * There is NO awarded-point total here or on any other booth surface (FR-124).
 * Each row carries its own figure and nothing sums them.
 */
export function BoothActivityTable({
  boothID,
  query,
  awards,
}: Readonly<{ boothID: string; query: string; awards: Page<BoothAward> }>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  /*
    WHY A REMOVAL WAS REFUSED, IN FULL (FR-016b). This read the message alone,
    so a refusal carrying only field errors showed nothing. The bin is not an
    input: no name is rendered, and every sentence the refusal carries is this
    table's alert.
  */
  const refusal = useFormErrors({ rendered: [] });

  /*
    The award awaiting confirmation (FR-185). Pressing the bin only SETS this —
    the dialog does the asking. A removal is undone only by yet another ledger
    entry, so a one-click bin would be the least reversible control on the
    screen with the least protection in front of it.
  */
  const [removing, setRemoving] = useState<BoothAward | null>(null);

  const remove = (award: BoothAward) => {
    refusal.clear();
    startTransition(async () => {
      const result = await reverseBoothAward(boothID, award.id);
      setRemoving(null);
      if (result.status === "error") {
        // The refusal's own sentences, never an invented one: an error with
        // nothing to say is a bug in the action, and reassuring copy here would
        // hide it. A second removal in particular arrives as the API's own
        // words saying the first one worked, and an admin who clicked twice
        // needs to read exactly that (FR-186).
        refusal.apply(result);
        return;
      }
      // The list, the visitor's balance and the leaderboard all move together,
      // and the server owns all three. Refetching is how they stay agreed —
      // patching this table's own copy is how they drift apart.
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <FormErrorAlert errors={refusal.unplaced} />
      <ConfirmDestructiveDialog
        open={removing !== null}
        title="Remove this award?"
        description={
          <>
            This deducts{" "}
            <span className="font-medium text-foreground">
              {removing ? Number(removing.points).toLocaleString("en-US") : ""}
            </span>{" "}
            points from{" "}
            <span className="font-medium text-foreground">
              {removing?.username || removing?.email}
            </span>
            &apos;s total.
          </>
        }
        confirmLabel="Yes, remove it"
        pendingLabel="Removing…"
        pending={pending}
        onConfirm={() => {
          if (removing) remove(removing);
        }}
        onCancel={() => setRemoving(null)}
      />
      <ServerDataTable
        columns={columns({ onRemove: setRemoving, pending })}
        page={awards}
        header={
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-foreground">
                Visitor activity
              </h2>
              <p className="pt-1 text-sm text-muted-foreground">
                Every award this booth has granted.
              </p>
            </div>
            <SearchParamInput
              name="query"
              placeholder="Search visitors by name or email"
              value={query}
              className="w-full sm:w-85.75"
            />
          </div>
        }
        // Names the ROLE that fills it. "No awards yet" alone reads as a
        // failure to load; an admin opening a booth on day one needs to know
        // the list waits on game masters, not on them.
        emptyContent="No awards yet. They appear here as game masters credit visitors at this booth."
      />
    </div>
  );
}

const column = createColumnHelper<DataTableFeatures, BoothAward>();

/*
  Built by a FUNCTION rather than at module scope, which is the one thing this
  table borrows from `tenant-sales-table` verbatim: the row action needs the
  caller's `onRemove` and its pending flag, and a module-scope definition has no
  way to reach either.
*/
const columns = ({
  onRemove,
  pending,
}: {
  /** ASKS. The reversal itself happens once the dialog is confirmed. */
  onRemove: (award: BoothAward) => void;
  pending: boolean;
}) =>
  column.columns([
    column.accessor("username", {
      header: "Username",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/20 bg-primary/10 text-xs font-bold text-primary"
          >
            {initialsOf(row.original.username || row.original.email)}
          </span>
          <span className="truncate font-medium">{row.original.username}</span>
        </span>
      ),
    }),
    column.accessor("email", {
      header: "Email",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="truncate text-muted-foreground">
          {row.original.email}
        </span>
      ),
    }),
    column.accessor("points", {
      header: "Points",
      enableSorting: false,
      // THIS AWARD'S OWN FIGURE, and the only figure on the screen. FR-124
      // removed the booth's awarded-point total everywhere, so there is nothing
      // above or below this column for it to be summed into.
      cell: ({ row }) => (
        <span className="font-bold tabular-nums text-primary">
          +{Number(row.original.points).toLocaleString("en-US")}
        </span>
      ),
    }),
    column.display({
      id: "remove",
      header: "",
      cell: ({ row }) => (
        <Button
          variant="outline"
          size="icon"
          disabled={pending}
          onClick={() => onRemove(row.original)}
          // NAMES THE VISITOR. A page of these is a page of identical bins to a
          // screen reader otherwise, and the one thing a reader must be sure of
          // before pressing is whose points are about to move.
          aria-label={`Remove the award for ${row.original.username || row.original.email}`}
        >
          <Trash2 aria-hidden className="size-4" />
        </Button>
      ),
    }),
  ]);
