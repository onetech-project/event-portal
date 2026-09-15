"use client";

import { useState, type ReactNode } from "react";

import { EventForm } from "@/components/super-admin/event/event-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * The "New event" button and the create dialog behind it (spec 027 FR-252).
 *
 * A client island because whether the dialog is open is exactly the kind of
 * state that should not be in the address: it is not worth sharing, not worth a
 * back step, and not worth a server round trip. The list it sits above is
 * rendered on the server.
 *
 * CREATE IS THE ONLY SURFACE THAT USES A DIALOG. Editing keeps its place on the
 * detail tab, where the record being edited is the page's subject — a dialog
 * there would cover the thing it is about. The FORM is the same component
 * either way; only the chrome differs.
 *
 * It was an inline panel that pushed the list down the page. The dialog is what
 * lets a much longer form — a date range, a rich description, an expected
 * visitor count — exist without the list moving underneath it.
 */
export function NewEventPanel({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      {/*
        The page heading arrives as a child rather than being rendered here, so
        it stays server-rendered while the button beside it is interactive.
      */}
      <div className="flex items-center justify-between">
        {children}
        <Button onClick={() => setOpen(true)}>New event</Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>New event</DialogTitle>
          </DialogHeader>

          {/*
            No `event` prop: its ABSENCE is what makes this a create. The form
            calls `router.refresh()` itself on success, so the list behind the
            dialog re-reads without this component arranging it.
          */}
          <EventForm
            workspace="super-admin"
            onCancel={() => setOpen(false)}
            onDone={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
