"use client";

import { ArrowLeft, Gamepad2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { BoothForm } from "@/components/admin/organisation/booth-form";
import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useFormErrors } from "@/hooks/useFormErrors";
import { overridesEventPoints } from "@/schema/points/booth";
import { saveBooth } from "@/services/admin/organisation";
import type { BoothRow } from "@/types/points/admin";

/**
 * A booth's identity and its two controls (design nodes 1115-11802, 1197-2445).
 *
 * This is `tenant-detail-header.tsx` with booth words, deliberately and almost
 * line for line: an organiser moves between the two screens all day, and two
 * headers that arrange the same four things differently is a cost paid on every
 * one of those crossings. Everything the tenant header decided — Edit and
 * Deactivate living here rather than on the list, no status badge, both
 * directions confirming — is decided the same way here and for the same
 * reasons, recorded below where they bind.
 *
 * ONE THING IS NEW: the override flag (FR-124). See the badge.
 */
export function BoothDetailHeader({ booth }: Readonly<{ booth: BoothRow }>) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();

  /*
    THE STATUS CHANGE'S REFUSAL, SHOWN IN THE CONFIRMATION THAT ASKED FOR IT.

    It was rendered at the top of this page, behind the still-open dialog and
    under its backdrop, so a refused "Yes, deactivate" looked like a button that
    did nothing (FR-016b, 2026-09-17). Nothing here is an input, so no name is
    rendered and everything the refusal carries is the dialog's alert. The edit
    dialog shows its own refusals, inside itself.
  */
  const refusal = useFormErrors({ rendered: [] });

  /*
    Whether this booth sets its own points, as a FACT and never as a figure.

    Computed here rather than read off one field because two different columns
    can put a booth into that state — its own award, or its own limit — and a
    header that read only `award_override` would show nothing at all for a booth
    that inherits the event's award but caps it per day. `overridesEventPoints`
    owns that rule so the editor and this header cannot disagree about what
    "overriding" means.
  */
  const overrides = overridesEventPoints(booth);

  const toggleActive = () =>
    start(async () => {
      refusal.clear();
      /*
        Only the STATUS.

        There is no `code` — the API generates a booth's number and ignores one
        sent (FR-188) — and, more sharply than on the tenant screen, there are
        no award keys either. `saveBooth` omits an `undefined` key and SENDS a
        `null` one, because that is what separates "leave it alone" from "clear
        it" (FR-187). A control that changes status must therefore send neither:
        passing the resolved award back would write an inherited value as an
        override, and passing null would silently return the booth to the
        event's points because somebody pressed Deactivate.
      */
      const result = await saveBooth({
        id: booth.id,
        name: booth.name,
        isActive: !booth.is_active,
      });
      if (result.status === "error") {
        refusal.apply(result);
        return;
      }
      setConfirming(false);
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <Link
        href="/admin/booths"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Back to booth management
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
          >
            {/*
              A gamepad, not the tenant header's shopfront. A booth is an
              ACTIVITY a visitor plays and is awarded for; a tenant is a
              merchant who sells. The two live one click apart in the same
              workspace, so the tile is the fastest way to say which screen this
              is before the name has been read.
            */}
            <Gamepad2 className="size-7" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.6px] text-foreground">
              {booth.name}
            </h1>
            <div className="flex items-center gap-2 pt-1">
              <p className="font-mono text-sm text-muted-foreground">
                {booth.code}
              </p>
              {/*
                THE OVERRIDE FLAG (FR-124) — the fact, never the value.

                "10, inherited" and "10, set here" are the two states FR-123
                requires be distinguishable, and this is what distinguishes them
                on a screen that cannot edit either. Printing the resolved award,
                the limit or the period here would put a second copy of a setting
                beside a control that cannot change it — and a stale copy the
                moment the event's default moves, since the booth row is fetched
                once per render and the event's default is not fetched at all.
                An admin who needs the numbers opens Edit, where all three are
                stated exactly and can be changed (FR-187).

                `secondary`, not `success` or `destructive`. Those two are the
                status vocabulary of the booth LIST, and this header carries no
                status (see the button below) — colouring a configuration fact
                like a status is how a reader concludes an overriding booth is
                somehow in a good or bad state.
              */}
              {overrides ? (
                <Badge variant="secondary">Custom points</Badge>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditing(true)}
          >
            Edit
          </Button>
          <Button
            type="button"
            // NOT `destructive` (FR-185). The warning lives in the dialog, where
            // it is read at the moment of the decision and beside the name of
            // the booth — rather than in a permanently tinted button colouring
            // the page's resting state around an action nobody has taken.
            //
            // This header shows NO status badge, which is the tenant header's
            // decision of 2026-09-04 applying unchanged: a detail page is read
            // with the control right there, and a button reading "Reactivate"
            // has already said the booth is off. That is also why the verb is
            // the verb and not something like "Toggle".
            variant={booth.is_active ? "default" : "success"}
            disabled={pending}
            // BOTH directions ask. Deactivating cuts every game master at this
            // booth off mid-event; reactivating GRANTS award access to all of
            // them, and a booth put back online can hand out points again
            // immediately. What makes a confirmation pointless is an action
            // that undoes itself by doing nothing, and neither of these does.
            onClick={() => setConfirming(true)}
          >
            {booth.is_active ? "Deactivate" : "Reactivate"}
          </Button>
        </div>
      </div>

      {/*
        Mounted from the first render and TOLD whether it is open, rather than
        created when Edit is pressed — the dialog owns its own open and close
        transition, and a form that only exists while open has nothing to
        animate out of. The tenant header does the same.
      */}
      <BoothForm
        open={editing}
        booth={booth}
        onSaved={() => {
          setEditing(false);
          router.refresh();
        }}
        onCancel={() => setEditing(false)}
      />

      {/*
        ONE DIALOG, TWO VOCABULARIES, as on the tenant screen. Reusing the
        deactivation's copy for the other direction would tell an admin they
        were about to revoke the access they are in fact restoring — worse than
        no dialog at all, because it would be read and believed.

        The words are DEACTIVATE, never delete. Nothing is removed: a booth with
        awards keeps them, the Activity tab keeps listing them, and the booth
        stays in the list afterwards — so a dialog promising an erasure would
        leave an admin reasonably concluding the action had failed.

        Its TONE does not switch, and that is the same accepted cost the tenant
        header records: a constructive action wears a destructive warning
        triangle. A `tone` prop on the shared dialog was declined there for one
        call site; this is the second, which is the moment the question is worth
        reopening — but reopening it belongs with the shared component, not here.
      */}
      <ConfirmDestructiveDialog
        open={confirming}
        title={booth.is_active ? "Deactivate booth?" : "Reactivate booth?"}
        description={
          booth.is_active ? (
            <>
              This immediately stops everyone at{" "}
              <span className="font-medium text-foreground">{booth.name}</span>{" "}
              from awarding points. Its history is kept, and you can reactivate
              it later.
            </>
          ) : (
            <>
              Every game master at{" "}
              <span className="font-medium text-foreground">{booth.name}</span>{" "}
              can sign in and award points again straight away.
            </>
          )
        }
        confirmLabel={booth.is_active ? "Yes, deactivate" : "Yes, reactivate"}
        pendingLabel={booth.is_active ? "Deactivating…" : "Reactivating…"}
        pending={pending}
        error={refusal.unplaced}
        onConfirm={toggleActive}
        onCancel={() => {
          // Forgotten on the way out, so the next confirmation starts clean.
          refusal.clear();
          setConfirming(false);
        }}
      />
    </div>
  );
}
