"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { formatPriceEntry } from "@/lib/format/rupiah";
import { toDateTimeLocal } from "@/lib/format";
import {
  ticketTypeFormSchema,
  type TicketTypeForm as FormValues,
} from "@/schema/ticket/ticket-type-form";
import { saveTicketType } from "@/services/ticket/save-ticket-type";
import type { EventAdminDetail } from "@/types/event/event";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

/**
 * Create AND edit a ticket type, in one dialog (spec 027 FR-246).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE COMPONENT. THE RECORD DECIDES WHICH MODE IT IS.
 *
 * `ticketType` absent is CREATE; present is EDIT. Title, button label and
 * defaults all derive from that single input — there is no `mode` prop, because
 * a mode that could disagree with the record is a state nobody wants to debug.
 *
 * It replaces `TicketTypeForm`, which was a `Card` the panel wrapped in a
 * dialog. The dialog is the component's own now, so the panel holds one piece of
 * state instead of two.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FIELDS AND NOTHING ELSE, AND ONE THING IS MISSING ON PURPOSE.
 *
 * The sold breakdown is gone (FR-246). It existed because an operator subtracted
 * released seats from remaining quota a second time (spec 025 FR-007), and this
 * dialog was its last surface — the flat table's status columns carry the same
 * units now, without the quota-holding split.
 *
 * AND THE QUOTA FIELD SAYS "QUOTA" WHILE MEANING WHAT REMAINS.
 * `ticket_types.quota` is the live counter checkout decrements, and this field
 * OVERWRITES it. On a ticket type that has sold 40 of 50 it therefore shows 10,
 * and nothing in this dialog says 40 were sold. An organiser who means "50 in
 * total" and types 50 creates forty seats that were never allocated.
 *
 * That is the accepted trade of the clarification of 2026-09-12, recorded here
 * because this is the file where someone would notice it. The table one screen
 * away is what carries the missing context.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function TicketFormDialog({
  event,
  workspace,
  ticketType,
  open,
  onClose,
}: Readonly<{
  /** The parent event, for the window bounds below. */
  event: EventAdminDetail;
  /**
   * Which workspace is saving — it picks the API route (FR-245). An event Admin
   * holds `/admin/ticket-types` and not the Super Admin's, and `auth.Authorize`
   * fails CLOSED, so a forgotten workspace is a dialog that silently cannot save.
   */
  workspace: "admin" | "super-admin";
  /** ABSENT is create, PRESENT is edit. There is no third state. */
  ticketType?: TicketTypeAdminView;
  open: boolean;
  onClose: () => void;
}>) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const isEditing = ticketType !== undefined;

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(ticketTypeFormSchema),
    defaultValues: {
      name: ticketType?.name ?? "",
      description: ticketType?.description ?? "",
      price: formatPriceEntry(ticketType?.price ?? ""),
      quota: ticketType?.quota ?? 0,
      salesStart: toDateTimeLocal(ticketType?.sales_start),
      salesEnd: toDateTimeLocal(ticketType?.sales_end),
      eventStart: toDateTimeLocal(ticketType?.event_start),
      eventEnd: toDateTimeLocal(ticketType?.event_end),
      // Defaults TRUE, matching the column, so a form that never touches the
      // switch cannot take a ticket off sale.
      isVisible: ticketType?.is_visible ?? true,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setMessage(null);

    // The payload mapping lives in the action, not here: it is the same mapping
    // whether the submission came from this dialog or from a direct POST, and
    // one copy is what keeps the two honest.
    const result = await saveTicketType(
      event.id,
      workspace,
      values,
      ticketType?.id,
    );
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      // Kept BESIDE `applyInvalidations`: invalidation refreshes the hydrated
      // list, and this refreshes what the page still renders as a server prop.
      router.refresh();
      onClose();
      return;
    }

    for (const [field, error] of Object.entries(result.fieldErrors ?? {})) {
      setError(field as keyof FormValues, { message: error });
    }
    if (result.message) setMessage(result.message);
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? `Edit ${ticketType.name}` : "Create ticket"}
          </DialogTitle>
        </DialogHeader>

        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Name" error={errors.name?.message}>
            <Input {...register("name")} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            {/*
              "Quota", as drawn. It writes `ticket_types.quota` ABSOLUTELY — see
              the note at the top of this file for what that costs on a ticket
              type with sales behind it.
            */}
            <Field label="Quota" error={errors.quota?.message}>
              <Input
                type="number"
                min={0}
                {...register("quota", { valueAsNumber: true })}
              />
            </Field>

            <Field label="Price" error={errors.price?.message}>
              {/*
                THE DISPLAYED AMOUNT lives in the field, and the action converts it
                to the API's decimal at the boundary (FR-246, FR-249). A
                `Controller` rather than `register`, because the value is
                reformatted on every keystroke rather than taken verbatim.
              */}
              <Controller
                control={control}
                name="price"
                render={({ field }) => (
                  <CurrencyInput
                    value={field.value}
                    onChange={field.onChange}
                  />
                )}
              />
            </Field>
          </div>

          <Field label="Remark" error={errors.description?.message}>
            <Textarea
              className="bg-background!"
              rows={3}
              {...register("description")}
            />
          </Field>

          {/*
            ONE control per range (FR-247).

            SALES may start before the event — the normal case — but must not
            outlive it. ADMISSION must fall inside the event at both ends. The
            bounds here are PRESENTATION: `checkSalesWindowWithin` and
            `checkEventWindowWithin` refuse an out-of-window submission
            independently, because rendering a control was never what granted
            anything (FR-218).
          */}
          <Controller
            control={control}
            name="salesStart"
            render={({ field: startField }) => (
              <Controller
                control={control}
                name="salesEnd"
                render={({ field: endField }) => (
                  <Field
                    label="Sales Start - End"
                    error={
                      errors.salesStart?.message ?? errors.salesEnd?.message
                    }
                  >
                    <DatePicker
                      type="range"
                      start={startField.value}
                      end={endField.value}
                      max={dayOf(event.end_date)}
                      placeholder="When this is on sale"
                      onChange={({ start, end }) => {
                        startField.onChange(start);
                        endField.onChange(end);
                      }}
                    />
                  </Field>
                )}
              />
            )}
          />

          <Controller
            control={control}
            name="eventStart"
            render={({ field: startField }) => (
              <Controller
                control={control}
                name="eventEnd"
                render={({ field: endField }) => (
                  <Field
                    label="Event Start - End"
                    error={
                      errors.eventStart?.message ?? errors.eventEnd?.message
                    }
                  >
                    <DatePicker
                      type="range"
                      start={startField.value}
                      end={endField.value}
                      min={dayOf(event.start_date)}
                      max={dayOf(event.end_date)}
                      placeholder="When this admits"
                      onChange={({ start, end }) => {
                        startField.onChange(start);
                        endField.onChange(end);
                      }}
                    />
                  </Field>
                )}
              />
            )}
          />

          {/*
            `is_visible`, and the label must keep saying what it does.

            OFF is the REGISTRATION path (spec 022): the type can never be bought
            or bundled, and an order carrying one is a free registration rather
            than a sale — which is what excludes it from the revenue figures
            (FR-242). Shortening this to something that reads as visibility alone
            would hide a distinction the money depends on.
          */}
          <Controller
            control={control}
            name="isVisible"
            render={({ field }) => (
              <label className="flex items-center gap-3 rounded-lg border p-3">
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  aria-label="Sell Tickets"
                />
                <span className="text-sm font-medium">Sell Tickets</span>
              </label>
            )}
          />

          <div className="flex items-center justify-end gap-3 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isEditing ? "Save" : "Create"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The `YYYY-MM-DD` half of an API timestamp, for a calendar bound.
 *
 * The bound is a DAY, not an instant: an event ending at 17:00 must still leave
 * its own last day selectable, and `DatePicker` widens the upper bound
 * to end-of-day for exactly that reason.
 */
function dayOf(timestamp: string | null | undefined): string | undefined {
  if (!timestamp) return undefined;
  return toDateTimeLocal(timestamp).slice(0, 10) || undefined;
}
