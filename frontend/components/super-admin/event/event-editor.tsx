"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";

import { EventStatusField } from "@/components/super-admin/event/event-status-field";
import { RichTextEditor } from "@/components/super-admin/event/rich-text-editor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { toDateTimeLocal } from "@/lib/format";
import { eventFormSchema, type EventForm } from "@/schema/event/event-form";
import type { EventAdminDetail } from "@/types/event/event";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { updateEvent } from "@/services/event/save-event";

/**
 * The event's own fields.
 *
 * Distinct from the create form on the list page, and deliberately: this one
 * carries the expected-visitor figure and edits the description through the
 * WYSIWYG editor, neither of which the create form offers.
 */
export function EventEditor({ event }: Readonly<{ event: EventAdminDetail }>) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EventForm>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: {
      name: event.name,
      slug: event.slug,
      description: event.description ?? "",
      venue: event.venue,
      address: event.address,
      startDate: toDateTimeLocal(event.start_date),
      endDate: toDateTimeLocal(event.end_date),
      bannerUrl: event.banner_url ?? "",
      scale: event.scale !== null ? String(event.scale) : "",
      status: event.status,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setMessage(null);
    setSaved(false);

    const result = await updateEvent(event.id, values);
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      setSaved(true);
      // Rescheduling can strand a ticket type's admission window, and the
      // warning that names which ones is rendered on the server from the saved
      // dates — so the page has to re-read to show it.
      // Kept, and load-bearing: this screen's event record is a server-rendered
      // PROP with no query behind it, so `applyInvalidations` reaches nothing
      // here. Only a re-render moves it (FR-005r-ii, FR-005b-i).
      router.refresh();
      return;
    }

    for (const [field, error] of Object.entries(result.fieldErrors ?? {})) {
      setError(field as keyof EventForm, { message: error });
    }
    if (result.message) setMessage(result.message);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Event details</CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}
        {saved && !message ? (
          <StatusAlert tone="success">Changes saved.</StatusAlert>
        ) : null}

        <form
          onSubmit={onSubmit}
          aria-label="Edit event"
          className="grid gap-4 sm:grid-cols-2"
        >
          <Field label="Name" error={errors.name?.message}>
            <Input {...register("name")} />
          </Field>
          <Field label="Slug" error={errors.slug?.message}>
            <Input {...register("slug")} />
          </Field>
          <Field label="Venue" error={errors.venue?.message}>
            <Input {...register("venue")} />
          </Field>
          <Field label="Address" error={errors.address?.message}>
            <Input {...register("address")} />
          </Field>
          <Field label="Starts" error={errors.startDate?.message}>
            <Input type="datetime-local" {...register("startDate")} />
          </Field>
          <Field label="Ends" error={errors.endDate?.message}>
            <Input type="datetime-local" {...register("endDate")} />
          </Field>
          <Field label="Banner URL" error={errors.bannerUrl?.message}>
            <Input {...register("bannerUrl")} placeholder="https://…" />
          </Field>
          <Field
            label="Scale"
            error={errors.scale?.message}
            hint="Expected visitors — shown on the event page as e.g. “30.000+ Visitors”."
          >
            <Input
              inputMode="numeric"
              placeholder="30000"
              {...register("scale")}
            />
          </Field>
          <EventStatusField control={control} error={errors.status?.message} />
          <div className="sm:col-span-2">
            <Field label="Description" error={errors.description?.message}>
              {/* WYSIWYG (spec 008 US4): HTML value; the server sanitizes on write. */}
              <Controller
                control={control}
                name="description"
                render={({ field }) => (
                  <RichTextEditor
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    ariaLabel="Event description editor"
                  />
                )}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
