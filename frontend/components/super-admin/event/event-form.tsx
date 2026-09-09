"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { EventStatusField } from "@/components/super-admin/event/event-status-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  eventFormSchema,
  type EventForm as EventValues,
} from "@/schema/event/event-form";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { createEvent, updateEvent } from "@/services/event/save-event";

const EMPTY: EventValues = {
  name: "",
  slug: "",
  description: "",
  venue: "",
  address: "",
  startDate: "",
  endDate: "",
  bannerUrl: "",
  scale: "",
  status: "DRAFT",
};

type Props = {
  /** Present when editing; absent when creating. */
  eventId?: string;
  defaultValues?: EventValues;
  title?: string;
  onDone?: () => void;
};

/**
 * The event form, for both creating and editing.
 *
 * React Hook Form owns the form (frontend-architecture-refactor FR-015) — the resolver validates
 * inline against the same schema the action re-validates against on the server,
 * so the two can never disagree about what "valid" means.
 */
export function EventForm({
  eventId,
  defaultValues = EMPTY,
  title = "New event",
  onDone,
}: Props) {
  const [message, setMessage] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EventValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues,
  });

  const onSubmit = handleSubmit(async (values) => {
    setMessage(null);

    const result = eventId
      ? await updateEvent(eventId, values)
      : await createEvent(values);
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      // Only on a create: an edit keeps what was typed, because the form is
      // still showing the record that was just saved.
      if (!eventId) reset(EMPTY);
      onDone?.();
      return;
    }

    for (const [field, error] of Object.entries(result.fieldErrors ?? {})) {
      setError(field as keyof EventValues, { message: error });
    }
    if (result.message) setMessage(result.message);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        {message ? <StatusAlert>{message}</StatusAlert> : null}

        <form
          onSubmit={onSubmit}
          aria-label={title}
          className="grid gap-4 sm:grid-cols-2"
        >
          <Field label="Name" error={errors.name?.message}>
            <Input {...register("name")} />
          </Field>
          <Field
            label="Slug"
            error={errors.slug?.message}
            hint="Used in the public URL."
          >
            <Input {...register("slug")} placeholder="jazz-night-2026" />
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
          <Field
            label="Banner URL"
            error={errors.bannerUrl?.message}
            hint="A link to an existing image — there is no upload here."
          >
            <Input {...register("bannerUrl")} placeholder="https://…" />
          </Field>
          <EventStatusField control={control} error={errors.status?.message} />
          <div className="sm:col-span-2">
            <Field label="Description" error={errors.description?.message}>
              <Textarea {...register("description")} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? eventId
                  ? "Saving…"
                  : "Creating…"
                : eventId
                  ? "Save changes"
                  : "Create event"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
