"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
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
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { TicketComponentPicker } from "@/components/ui/ticket-component-picker";
import { useFormErrors } from "@/hooks/useFormErrors";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { priceEntryFromApi } from "@/lib/format/rupiah";
import { toDateTimeLocal } from "@/lib/format";
import {
  packageFormSchema,
  type PackageForm as FormValues,
} from "@/schema/ticket/package-form";
import { savePackage } from "@/services/ticket/save-package";
import type { EventAdminDetail } from "@/types/event/event";
import type { PackageAdminView } from "@/types/ticket/package";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * Create AND edit a package, in one dialog (spec 027 FR-248, FR-249).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SAME CONTRACT AS `TicketFormDialog`, AND A DELIBERATELY SEPARATE FILE.
 *
 * `pkg` absent is CREATE, present is EDIT — one component, no `mode` prop. What
 * it is NOT is the ticket dialog switching on a kind: `order_items_line_kind_chk`
 * refuses a line carrying both a ticket type and a package, the two records are
 * created and deleted through their own endpoints, and a package is composed
 * from ticket types so it carries a list the other has no field for.
 *
 * Two dialogs, one contract.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWO FIELDS THE TICKET DIALOG HAS ARE ABSENT, AND NEITHER IS AN OVERSIGHT.
 *
 * NO ADMISSION WINDOW. A package admits through the ticket types it contains,
 * each with its own — there is no column here to hold one, and the inventory
 * table says exactly that in its `Admits` cell.
 *
 * NO QUOTA. `packages` carries no quota column: what a package can sell is
 * DERIVED from its constituents' remaining quota and moves as they sell. The
 * table's `Available` column is where that number is read.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/*
  The names this dialog has an error SLOT for (FR-016b). `components` owns every
  path beneath it — `components.0.quantity`, `components[1].ticket_type_id` — and
  the sales range shows `start ?? end`, so both of its names are rendered.
  `isActive` is not: the switch renders no error, so a refusal filed under it
  goes to the dialog's alert.
*/
const RENDERED = [
  "name",
  "price",
  "description",
  "components",
  "salesStart",
  "salesEnd",
] as const;

export function PackageFormDialog({
  event,
  ticketTypes,
  pkg,
  open,
  onClose,
}: Readonly<{
  event: EventAdminDetail;
  /** A package is composed FROM these, so its form needs the list. */
  ticketTypes: TicketTypeAdminView[];
  /** ABSENT is create, PRESENT is edit. */
  pkg?: PackageAdminView;
  open: boolean;
  onClose: () => void;
}>) {
  /* Which workspace is saving — it picks the API route (FR-245), and it comes
     from the ADDRESS since spec 030: the page this dialog opens on already says
     which console it is. */
  const workspace = useStaffWorkspace();
  const router = useRouter();
  const isEditing = pkg !== undefined;

  /*
    ONLY SELLABLE TICKET TYPES MAY BE BUNDLED.

    `is_visible = FALSE` is the REGISTRATION path (spec 022): such a type can
    never be bought, and containment guarantees it can never be bundled either.
    Offering one here would build a package the API refuses on save.
  */
  const bundleable = ticketTypes.filter((t) => t.is_visible);

  const {
    control,
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(packageFormSchema),
    defaultValues: {
      name: pkg?.name ?? "",
      description: pkg?.description ?? "",
      price: priceEntryFromApi(pkg?.price ?? ""),
      salesStart: toDateTimeLocal(pkg?.sales_start),
      salesEnd: toDateTimeLocal(pkg?.sales_end),
      isActive: pkg?.is_active ?? true,
      // THE STORED QUANTITY, not 1. Flattening it here is the bug FR-249 fixes:
      // a package of two adult tickets would be rewritten to one of each on the
      // first save, and the loss would surface only when the seats were used.
      components: (pkg?.components ?? []).map((component) => ({
        ticketTypeId: component.ticket_type_id,
        quantity: component.quantity_per_unit,
      })),
    },
  });

  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (name, sentence) =>
      setError(
        /*
          AN ITEM'S REFUSAL IS PLACED ON THE LIST. The Tickets field shows one
          line and reads `components.message` first; set under the item's own
          path, a key it does not read — `quantity_per_unit` rather than
          `quantity` — would be placed and still never seen.
        */
        (name.startsWith("components")
          ? "components"
          : name) as keyof FormValues,
        { type: "server", message: sentence },
      ),
  });

  const onSubmit = handleSubmit(async (values) => {
    refusal.clear();

    const result = await savePackage(event.id, workspace, values, pkg?.id);
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      router.refresh();
      onClose();
      return;
    }

    // What lands on an input goes there; the message, and a field error under
    // a name this dialog has no slot for, go to the alert below (FR-016b).
    refusal.apply(result);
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
            {isEditing ? `Edit ${pkg.name}` : "Create package"}
          </DialogTitle>
        </DialogHeader>

        <FormErrorAlert errors={refusal.unplaced} />

        <form onSubmit={onSubmit} className="space-y-4">
          <Field label="Name" error={errors.name?.message}>
            <Input {...register("name")} />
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
                <CurrencyInput value={field.value} onChange={field.onChange} />
              )}
            />
          </Field>

          <Field label="Remark" error={errors.description?.message}>
            <Textarea
              className="bg-background!"
              rows={3}
              {...register("description")}
            />
          </Field>

          <Controller
            control={control}
            name="components"
            render={({ field }) => (
              /*
                `errors.components?.message` alone is NOT enough: zod reports a
                per-ITEM problem at `components.0.ticketTypeId`, and an error
                nothing renders is a form that refuses to submit with no
                explanation. The first item's message is surfaced as a fallback.
              */
              <Field
                label="Tickets"
                error={
                  errors.components?.message ??
                  errors.components?.find?.((e) => e)?.ticketTypeId?.message ??
                  errors.components?.find?.((e) => e)?.quantity?.message
                }
              >
                <TicketComponentPicker
                  options={bundleable.map((t) => ({
                    id: t.id,
                    name: t.name,
                    quota: t.quota,
                  }))}
                  value={field.value}
                  onChange={field.onChange}
                />
              </Field>
            )}
          />

          {/* Sales only — a package has no admission window of its own. */}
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

          {/*
            `is_active`. NOT the ticket dialog's "Sell Tickets": that one carries
            the registration meaning (`is_visible = FALSE` makes a type
            registration-only and excludes its orders from revenue). This is a
            plain on-sale flag, and describing the two alike would blur a
            distinction the money depends on.
          */}
          <Controller
            control={control}
            name="isActive"
            render={({ field }) => (
              <label className="flex items-center gap-3 rounded-lg border p-3">
                <Switch
                  checked={field.value}
                  onCheckedChange={field.onChange}
                  aria-label="Active"
                />
                <span className="text-sm font-medium">Active</span>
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

/** The `YYYY-MM-DD` half of an API timestamp, for a calendar bound. */
function dayOf(timestamp: string | null | undefined): string | undefined {
  if (!timestamp) return undefined;
  return toDateTimeLocal(timestamp).slice(0, 10) || undefined;
}
