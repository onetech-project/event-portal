"use client";

import { createColumnHelper } from "@tanstack/react-table";
import { Copy, Image as ImageIcon, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { EventFilter } from "@/components/shared/event-filter";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { Button } from "@/components/ui/button";
import { ServerDataTable } from "@/components/ui/data-table/server-data-table";
import { type DataTableFeatures } from "@/lib/data-table/features";
import { formatPoints } from "@/lib/points/format-points";
import { initialsOf } from "@/lib/points/visitor-name";
import { useCopyToClipboard } from "@/hooks/useCopyToClipboard";
import { useFormErrors } from "@/hooks/useFormErrors";
import { reverseStorySubmission } from "@/services/points/story/reverse-submission";
import type { Page } from "@/types/common/paging";
import type { StorySubmissionRow } from "@/types/points/visitor";

import { ProofViewerDialog } from "./proof-viewer-dialog";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * Story Management (spec 029 FR-064–FR-068, design node 1244-5376).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE COMPONENT FOR BOTH CONSOLES, the user-management precedent.
 *
 * An Admin's list and a Super Admin's differ by exactly two things: the event
 * filter leading the row, and the event column. Two copies would drift on
 * precisely those, and the screen whose job is removing abusive claims is the
 * worst place for two versions of "what does Delete do".
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * DELETE IS A REVERSAL. The confirmation says "Delete Point?" because that is
 * the design's word, and what happens is a compensating ledger entry — the
 * claim and its removal both stay answerable afterwards (Principle XI).
 */
export function StorySubmissionsTable({
  submissions,
  query,
  showEventFilter = false,
  eventId,
}: Readonly<{
  submissions: Page<StorySubmissionRow>;
  query: string;
  showEventFilter?: boolean;
  /** The event the Super Admin has narrowed to, if any. */
  eventId?: string;
}>) {
  // Which console this is, from the address (spec 030 FR-029).
  const workspace = useStaffWorkspace();
  const [viewing, setViewing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StorySubmissionRow | null>(null);
  /*
    WHY A DELETE WAS REFUSED, IN FULL (FR-016b). This read the message alone,
    so a refusal carrying only field errors showed nothing. A row action renders
    no input, so every sentence is the alert's.
  */
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();

  function remove() {
    if (removing === null) return;
    const target = removing;
    refusal.clear();
    startTransition(async () => {
      const result = await reverseStorySubmission(target.id, workspace);
      setRemoving(null);
      // The API's own sentence: a second press is refused by the unique index,
      // and its words say the first press worked. A success clears it.
      refusal.apply(result);
    });
  }

  return (
    <>
      <ServerDataTable
        columns={columns(setViewing, setRemoving)}
        page={submissions}
        header={
          <div className="flex flex-wrap items-center justify-between gap-3">
            {showEventFilter ? (
              <EventFilter value={eventId} selectedLabel={undefined} />
            ) : (
              <span />
            )}
            <SearchParamInput
              name="query"
              // NAMES what the box matches (FR-174): staff are given one of the
              // three by whoever reported the story.
              placeholder="Search by name, username or email"
              value={query}
              className="w-full sm:w-85.75"
            />
          </div>
        }
        emptyContent="No story submissions yet. They appear here as visitors claim the mission."
      />

      <FormErrorAlert errors={refusal.unplaced} className="mt-3" />

      <ProofViewerDialog
        submissionId={viewing}
        open={viewing !== null}
        onClose={() => setViewing(null)}
      />

      <ConfirmDestructiveDialog
        open={removing !== null}
        title="Delete Point?"
        description={
          removing === null
            ? ""
            : `This will deduct ${formatPoints(removing.points_awarded)} points from ${removing.username} total score and cannot be undone.`
        }
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        pending={pending}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
    </>
  );
}

const column = createColumnHelper<DataTableFeatures, StorySubmissionRow>();

/**
 * Built by a function rather than at module scope: the row actions close over
 * the dialogs' setters and over which console this is.
 */
function columns(
  onView: (id: string) => void,
  onRemove: (row: StorySubmissionRow) => void,
) {
  return column.columns([
    /*
      ───────────────────────────────────────────────────────────────────────
      FIVE COLUMNS AND AN ACTION, exactly as node 1244-5376 draws them
      (clarified 2026-09-16). What went: the submission's TIME — the list is
      already newest-first, so the column restated the order it is sorted by —
      and the visitor's real NAME, which repeats what the handle identifies.

      Search still matches all three (FR-174): what a column shows and what a
      query reaches are different questions, and staff are handed a name as
      often as a handle.
      ───────────────────────────────────────────────────────────────────────
    */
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
          <span className="truncate">{row.original.username}</span>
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
    column.display({
      id: "proofs",
      header: "Proofs",
      /*
        ONE BUTTON, NOT ONE PER PROOF (clarified 2026-09-16).

        It was three — @JIVE, @MANJO, Story — and all three opened the SAME
        dialog, so the row carried two controls that did nothing the first did
        not. The design draws one chip; what it opens is a carousel of all
        three, which is where a reader compares them anyway.

        The header says "Proofs" rather than the design's literal "@JIVE": the
        account a submission follows is per-event configuration now (FR-080),
        and the Super Admin's copy of this table spans every event at once.
      */
      cell: ({ row }) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          // NAMES the visitor: several rows to a page, and a reader has to know
          // whose claim they are about to look at.
          aria-label={`View the proofs from ${row.original.username}`}
          onClick={() => onView(row.original.id)}
          className="h-7 gap-1.5 px-2 text-xs"
        >
          <ImageIcon aria-hidden className="size-3" />
          {row.original.proofs.length}
        </Button>
      ),
    }),
    column.accessor("story_link", {
      header: "Link Story",
      enableSorting: false,
      cell: ({ row }) => <StoryLinkCell link={row.original.story_link} />,
    }),
    column.accessor("points_awarded", {
      header: "Points",
      enableSorting: false,
      cell: ({ row }) => (
        <span className="font-semibold tabular-nums text-primary">
          +{formatPoints(row.original.points_awarded)}
        </span>
      ),
    }),
    column.display({
      id: "remove",
      header: "",
      // FROZEN against the horizontal scroll (FR-257), as the leaderboard's row
      // actions are: five columns outrun a narrow window, and the control that
      // takes points back is the last one that should scroll out of reach.
      meta: { frozen: true },
      cell: ({ row }) => (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Delete the submission from ${row.original.username}`}
          onClick={() => onRemove(row.original)}
          className="size-8 text-destructive"
        >
          <Trash2 aria-hidden className="size-4" />
        </Button>
      ),
    }),
  ]);
}

/**
 * The link, and a way to take it.
 *
 * A copy control rather than an anchor that opens Instagram: the link is
 * evidence a member of staff pastes somewhere, and a middle-click into a social
 * network is not what the column is for. A claim with no link says so (FR-045).
 */
function StoryLinkCell({ link }: Readonly<{ link: string | null }>) {
  const { copy } = useCopyToClipboard();
  if (link === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className="flex items-center gap-2">
      <span className="max-w-50 truncate text-muted-foreground">{link}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Copy the story link"
        onClick={() => void copy(link)}
        className="size-7"
      >
        <Copy aria-hidden className="size-3.5" />
      </Button>
    </span>
  );
}
