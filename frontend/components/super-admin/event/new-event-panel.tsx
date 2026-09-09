"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { EventForm } from "@/components/super-admin/event/event-form";
import { Button } from "@/components/ui/button";

/**
 * The "New event" toggle and the form behind it.
 *
 * A client island because whether the form is open is exactly the kind of state
 * that should not be in the address: it is not worth sharing, not worth a back
 * step, and not worth a server round trip. The list it sits above is rendered on
 * the server.
 */
export function NewEventPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  return (
    <>
      {/*
        The page heading arrives as a child rather than being rendered here, so
        it stays server-rendered while the toggle beside it is interactive.
      */}
      <div className="flex items-center justify-between">
        {children}
        <Button
          onClick={() => setOpen((wasOpen) => !wasOpen)}
          variant="outline"
        >
          {open ? "Cancel" : "New event"}
        </Button>
      </div>

      {open ? (
        <div className="mb-8">
          <EventForm
            onDone={() => {
              setOpen(false);
              // The action already revalidated this path on the server; this is
              // what makes the current view fetch the refreshed markup rather
              // than waiting for the next navigation.
              // Kept, and load-bearing: this screen's event record is a server-rendered
              // PROP with no query behind it, so `applyInvalidations` reaches nothing
              // here. Only a re-render moves it (FR-005r-ii, FR-005b-i).
              router.refresh();
            }}
          />
        </div>
      ) : null}
    </>
  );
}
