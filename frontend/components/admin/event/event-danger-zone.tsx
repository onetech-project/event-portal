"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import type { EventAdminDetail } from "@/types/event/event";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { deleteEvent } from "@/services/event/delete-event";

/**
 * Deleting the event.
 *
 * The refusal matters more than the success: an event with orders against it
 * cannot be deleted, and the API's own message says why. That message is shown
 * unchanged (frontend-architecture-refactor FR-019) — it is the difference between the admin
 * understanding they are being protected and concluding the button is broken.
 */
export function EventDangerZone({
  event,
}: Readonly<{ event: EventAdminDetail }>) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove() {
    if (
      !window.confirm(
        `Delete "${event.name}" and its ${event.ticket_types.length} ticket type(s)?`,
      )
    ) {
      return;
    }

    setMessage(null);
    startTransition(async () => {
      const result = await deleteEvent(event.id);
      // The keys the action named (FR-005b-i). A no-op on failure.
      applyInvalidations(result);
      if (result.status === "success") {
        router.push("/admin/events");
        return;
      }
      setMessage(result.message ?? "The event could not be deleted.");
    });
  }

  return (
    <Card className="ring-destructive/30">
      <CardHeader>
        <CardTitle className="text-destructive">Delete this event</CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Deleting the event also deletes all {event.ticket_types.length} of its
          ticket types. It is rejected if any of them has already been ordered.
        </p>

        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <Button variant="destructive" disabled={pending} onClick={remove}>
          {pending ? "Deleting…" : "Delete event"}
        </Button>
      </CardContent>
    </Card>
  );
}
