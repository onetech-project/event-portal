"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDestructiveDialog } from "@/components/shared/confirm-destructive-dialog";
import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import { useFormErrors } from "@/hooks/useFormErrors";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deleteEvent } from "@/services/event/delete-event";

/**
 * The event detail header's delete control (spec 027 FR-229).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * RENDERED ONLY FOR A SUPER ADMIN, AND THE ABSENCE IS NOT THE CONTROL.
 *
 * An event Admin's page does not mount this component at all — no disabled
 * button, no tooltip. A disabled control advertises a capability the role will
 * never hold and needs explaining on a page every Admin sees.
 *
 * But absence from markup is PRESENTATION. The API refuses an Admin's delete
 * independently, and must: FR-218's rule is that rendering a control was never
 * what granted access. Both halves are required, and this file is only the
 * cheaper one.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Replaces `EventDangerZone`, which sat at the bottom of the old single-page
 * detail and was DELETED once nothing imported it. The tab layout has no bottom
 * to put a danger zone at — one below the Fees tab would be reachable from a
 * single tab and invisible from six.
 */
export function DeleteEventButton({
  eventId,
  eventName,
  ticketTypeCount,
}: {
  eventId: string;
  eventName: string;
  ticketTypeCount: number;
}) {
  const router = useRouter();
  // A delete renders no field, so every sentence a refusal carries — its
  // message AND any field errors — is unplaced, and shown (FR-016b).
  const refusal = useFormErrors({ rendered: [] });
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  function remove() {
    setConfirming(false);
    refusal.clear();
    startTransition(async () => {
      const result = await deleteEvent(eventId);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        router.push("/super-admin/events");
        return;
      }
      // THE REFUSAL MATTERS MORE THAN THE SUCCESS. `ticket_types.event_id` is
      // ON DELETE RESTRICT, so an event with ticket types is refused by the
      // database and the API explains why. That message is shown unchanged
      // (FR-019): it is the difference between an admin understanding they are
      // being protected and concluding the button is broken. The fallback is
      // for a refusal that said nothing at all.
      refusal.apply({
        ...result,
        message: result.message ?? "The event could not be deleted.",
      });
    });
  }

  return (
    <>
      <Button
        variant="destructive"
        size="sm"
        disabled={pending}
        onClick={() => setConfirming(true)}
      >
        Delete event
      </Button>

      {refusal.unplaced.length > 0 ? (
        <div className="mt-3 w-full">
          <FormErrorAlert errors={refusal.unplaced} />
        </div>
      ) : null}

      <ConfirmDestructiveDialog
        open={confirming}
        title="Delete this event?"
        description={
          <>
            <span className="font-medium text-foreground">{eventName}</span> and
            its {ticketTypeCount} ticket{" "}
            {ticketTypeCount === 1 ? "type" : "types"} are deleted. This is
            refused if any of them has already been ordered.
          </>
        }
        confirmLabel="Yes, delete it"
        pendingLabel="Deleting…"
        pending={pending}
        onConfirm={remove}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}
