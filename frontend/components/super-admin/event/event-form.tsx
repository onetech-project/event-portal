"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { EventSlugField } from "@/components/super-admin/event/event-slug-field";
import { EventStatusField } from "@/components/super-admin/event/event-status-field";
import { RichTextEditor } from "@/components/super-admin/event/rich-text-editor";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { ImageDropzone } from "@/components/ui/image-dropzone";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { slugify } from "@/lib/event/slugify";
import { uploadBrandImage } from "@/lib/event/upload-brand-asset";
import { toDateTimeLocal } from "@/lib/format";
import {
  eventFormSchema,
  type EventForm as EventValues,
} from "@/schema/event/event-form";
import { createEvent, updateEvent } from "@/services/event/save-event";
import type { EventAdminView } from "@/types/event/event";
import { useStaffWorkspace } from "@/hooks/useStaffWorkspace";

/**
 * The event's fields — ONE form, for creating and for editing (spec 027 FR-252).
 *
 * ═════════════════════════════════════════════════════════════════════════════
 * WHICH IT IS, IS DECIDED BY WHETHER A RECORD WAS PASSED. THERE IS NO `mode`.
 *
 * A `mode` prop would let the two disagree — a caller could pass a record and
 * say "create", and the form would have to pick one to believe. The record is
 * the only fact either surface actually has, so it is the only input: absent is
 * create, present is edit, and the two readings cannot diverge.
 *
 * Until this merge there were two components. `event-editor.tsx` carried the
 * expected-visitor figure and the WYSIWYG description; this one carried neither,
 * so an event CREATED here could not be given either without being saved and
 * then re-opened. That is the divergence a single form exists to make
 * impossible.
 * ═════════════════════════════════════════════════════════════════════════════
 *
 * IT RENDERS NO CARD AND NO DIALOG. Create wraps it in a dialog, edit renders it
 * inside the detail tab's card — the chrome belongs to the surface, and a form
 * that brought its own would nest a card inside a dialog on one of them.
 */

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

// The names this form has an error SLOT for (FR-016b); the range shows either
// date, so both. Anything else a refusal names — and a banner that did not
// upload after a good save — is toasted.
const RENDERED = [
  "name",
  "slug",
  "venue",
  "address",
  "startDate",
  "endDate",
  "status",
  "scale",
  "bannerUrl",
  "description",
] as const;

/** The saved record as the form's fields. */
function toValues(event: EventAdminView): EventValues {
  return {
    name: event.name,
    slug: event.slug,
    description: event.description ?? "",
    venue: event.venue,
    address: event.address,
    startDate: toDateTimeLocal(event.start_date),
    endDate: toDateTimeLocal(event.end_date),
    bannerUrl: event.banner_url ?? "",
    // `0` is a real expected-visitor count and `null` is "not stated", so the
    // check is against null rather than falsiness.
    scale: event.scale !== null ? String(event.scale) : "",
    status: event.status,
  };
}

export function EventForm({
  event,
  bannerPreviewUrl,
  onCancel,
  onDone,
}: Readonly<{
  /** Present when editing; absent when creating. */
  event?: EventAdminView;
  /**
   * The uploaded banner's SIGNED link, for the preview only (spec 032 FR-021b).
   * Never the `bannerUrl` value: saved to `events.banner_url`, it dies in 7 days.
   */
  bannerPreviewUrl?: string | null;
  /** Given by a surface that can close, such as the create dialog. */
  onCancel?: () => void;
  onDone?: () => void;
}>) {
  /*
    Which workspace is saving — it picks the API route (FR-245). An event Admin
    holds `PUT /admin/event` and not the Super Admin's by-id route, and
    `auth.Authorize` fails CLOSED, so the wrong one is refused outright. Read
    from the ADDRESS since spec 030, because the screen already says which
    console it is.
  */
  const workspace = useStaffWorkspace();
  const router = useRouter();

  const defaults = event ? toValues(event) : EMPTY;

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<EventValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: defaults,
  });

  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (field, sentence) =>
      setError(field as keyof EventValues, {
        type: "server",
        message: sentence,
      }),
  });

  /*
    ═══════════════════════════════════════════════════════════════════════════
    CUSTOM SLUG: THE INPUT IS ALWAYS RENDERED. THE TOGGLE SETS ITS `disabled`.

    Off — the default — the input is DISABLED and shows the slug derived from
    the Name as it is typed, so an organiser SEES the address they are about to
    create without being able to fumble it. On, the same input becomes ENABLED
    and holds whatever they type.

    IT IS NOT MOUNTED AND UNMOUNTED. Hiding the field until the toggle is on
    would hide the very thing the toggle is about: an organiser turning it on
    would be editing a value they had never seen.

    AN EXISTING EVENT STARTS WITH THE TOGGLE ON, because its slug is already a
    decision someone made. Deriving over it on the first keystroke in Name would
    silently re-address a live event.
    ═══════════════════════════════════════════════════════════════════════════
  */
  const [banner, setBanner] = useState<File | null>(null);
  const [customSlug, setCustomSlug] = useState(Boolean(event));

  /*
    ═══════════════════════════════════════════════════════════════════════════
    THE FORM OWNS THREE THINGS `reset()` CANNOT REACH, AND THIS PUTS THEM BACK.

    `reset()` knows only about REGISTERED fields. `customSlug`, `banner` and the
    refusal are component state beside the form, so a Cancel wired to `reset`
    alone visibly restores the text boxes and silently leaves the rest
    (FR-252).

    THE BANNER IS THE ONE THAT MATTERS. The other two are visible — an
    operator can see a toggle flip back. A banner left behind is not: it is
    still uploaded and attached by the NEXT Save, which is a change the operator
    was already told was cancelled, and nothing on screen says so.

    ONE FUNCTION, TWO CALL SITES: Cancel, and the successful-create branch.
    After a create, a toggle left ON means the next event made in that dialog
    session starts with a slug that no longer follows the Name — the same hole,
    somewhere an operator is even less likely to look for it.
    ═══════════════════════════════════════════════════════════════════════════
  */
  const resetOwnState = () => {
    setBanner(null);
    refusal.clear();
    // Back to where THIS form began: off for a create, on for an edit, because
    // an existing slug is already a decision someone made.
    setCustomSlug(Boolean(event));
  };
  const name = useWatch({ control, name: "name" });
  const slug = useWatch({ control, name: "slug" });

  /*
    Renaming a PUBLISHED event's slug breaks every link already handed out:
    nothing redirects the old address, and `/event/<slug>` is what guests were
    given. The warning names that cost — and the save is NOT refused, because an
    organiser who has decided to rename is entitled to (FR-252).

    A DRAFT has no shared address yet, so there is nothing to warn about.
  */
  const slugRenameWarning =
    event?.status === "PUBLISHED" && slug !== "" && slug !== event.slug;

  useEffect(() => {
    // The derivation STOPS the moment the toggle is on: from then on the value
    // is the operator's, and overwriting it on the next keystroke in Name would
    // be the worst available behaviour.
    if (customSlug) return;
    setValue("slug", slugify(name ?? ""), { shouldValidate: false });
  }, [customSlug, name, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    refusal.clear();

    const result = event
      ? await updateEvent(event.id, workspace, values)
      : await createEvent(values);
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      /*
        ═══════════════════════════════════════════════════════════════════════
        THE BANNER IS CLAIMED AFTER THE SAVE, NOT BEFORE IT.

        On the CREATE path the event does not exist while its banner is being
        chosen, so there is no id to mint a credential against and nothing to
        claim the upload for. `createEvent` hands the new id back for exactly
        this (FR-252).

        A FAILED UPLOAD DOES NOT UNDO THE SAVE. The event is created or updated
        either way, and the message says the image did not attach — rolling the
        event back because its picture failed would throw away everything else
        the operator typed, to fix the least important field on the form. They
        can choose the image again on the detail screen.
        ═══════════════════════════════════════════════════════════════════════
      */
      const targetId = event?.id ?? result.eventId;
      if (banner && targetId) {
        const uploaded = await uploadBrandImage(
          banner,
          targetId,
          workspace,
          "banner",
        );
        if (!uploaded.ok) {
          refusal.apply({ status: "error", message: uploaded.error });
          setBanner(null);
          router.refresh();
          return;
        }
        setBanner(null);
      }

      // A create empties the form; an edit keeps what was typed, because the
      // form is still showing the record that was just saved.
      if (event) {
        toast.success("Changes saved.");
      } else {
        reset(EMPTY);
        resetOwnState();
      }
      // Kept BESIDE `applyInvalidations`, and load-bearing: the event record on
      // these screens is a server-rendered PROP with no query behind it, so
      // invalidation reaches nothing here. Only a re-render moves it — and
      // rescheduling can strand a ticket type's admission window, whose warning
      // is rendered on the server from the saved dates (FR-005r-ii, FR-005b-i).
      router.refresh();
      onDone?.();
      return;
    }

    refusal.apply(result);
  });

  return (
    <form
      onSubmit={onSubmit}
      aria-label={event ? "Edit event" : "New event"}
      /*
        ═════════════════════════════════════════════════════════════════════
        THE COLUMN COUNT ANSWERS TO THIS FORM'S WIDTH, NOT THE WINDOW'S.

        `sm:` is a VIEWPORT breakpoint, and this form is not sized by the
        viewport: it renders inside a content column the event detail's side
        rail has already narrowed. Measured — a wide window applied two columns
        at ~250px each, clipping the Status select to "PUBLISHEI" and
        truncating the date range (FR-252).

        `@container` plus `@2xl:` reads the FORM's own width instead, so the
        drawn layout survives wherever it is placed. Every span below answers to
        the same container; one that does not reintroduces the defect a row at a
        time.
        ═════════════════════════════════════════════════════════════════════
      */
      className="@container grid gap-4 @2xl:grid-cols-2 [&>*]:min-w-0"
    >
      {slugRenameWarning ? (
        <div className="@2xl:col-span-2">
          <StatusAlert tone="warning">
            This event is published. Changing its address stops the existing
            link working — anyone holding {`/event/${event.slug}`} will get a
            “not found” page, and nothing redirects them.
          </StatusAlert>
        </div>
      ) : null}

      <Field label="Name" error={errors.name?.message}>
        <Input {...register("name")} />
      </Field>

      <EventSlugField
        register={register}
        error={errors.slug?.message}
        enabled={customSlug}
        onEnabledChange={setCustomSlug}
      />

      <Field label="Venue" error={errors.venue?.message}>
        <Input {...register("venue")} />
      </Field>

      <Field label="Address" error={errors.address?.message}>
        <Input {...register("address")} />
      </Field>

      {/*
        ONE control for the event's own range (FR-247), and deliberately
        UNBOUNDED: an event's dates are what every other window is bounded BY.
        A ticket's sales window may not outlive the event; the event itself has
        nothing above it to sit inside.
      */}
      <Controller
        control={control}
        name="startDate"
        render={({ field: startField }) => (
          <Controller
            control={control}
            name="endDate"
            render={({ field: endField }) => (
              <Field
                label="Event Start - End"
                error={errors.startDate?.message ?? errors.endDate?.message}
              >
                <DatePicker
                  type="range"
                  start={startField.value}
                  end={endField.value}
                  placeholder="When the event runs"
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
        ═════════════════════════════════════════════════════════════════════
        STATUS AND SCALE SHARE THE RIGHT COLUMN, BESIDE Event Start - End.

        That is the drawn layout, and deleting the pairing to fix the clipping
        was the wrong repair: what cut "PUBLISHED" down to "PUBLISHEI" was a
        nested `grid grid-cols-2` with NO gap and NO breakpoint, which split one
        column in two at EVERY width. The pairing was never the problem.

        So the pair comes back as a flex row that WRAPS, inside its own named
        container: two abreast while the column can hold them, stacked when it
        cannot. `min-w-0` on both is what lets them shrink at all — without it a
        flex child refuses to go below its content and pushes the track wider,
        which is the other half of why the columns looked unbalanced.
        ═════════════════════════════════════════════════════════════════════
      */}
      <div className="@container/pair flex min-w-0 flex-wrap gap-4">
        <div className="min-w-0 flex-1 basis-40">
          <EventStatusField control={control} error={errors.status?.message} />
        </div>
        {/*
        SCALE IS NOT IN THE DRAWING, AND IS KEPT ANYWAY.
        
        It is the expected-visitor figure the public event page renders in its
        info bar as e.g. "30.000+ Visitors". Dropping it because a sketch of the
        form omitted it would silently remove the only place that number can be
        set — the drawing is of the layout, not an inventory of the fields.
        */}
        <div className="min-w-0 flex-1 basis-32">
          <Field label="Scale" error={errors.scale?.message}>
            <Input
              inputMode="numeric"
              placeholder="30000"
              {...register("scale")}
            />
          </Field>
        </div>
      </div>

      {/*
        THE FIELD IS GONE, THE COLUMN IS NOT. `events.banner_url` still exists
        and the guest pages still read it — what was removed is the text input
        that asked an organiser to paste a URL for an image they had no way to
        host (FR-252).
      */}
      {/*
        NOT wrapped in `Field`. `Field` associates its label by NESTING the
        control inside the `<label>`, and the dropzone is TWO controls — the
        browse button and the file input — so one label would name both and
        `getByLabelText("Banner")` resolves to neither. The file input carries
        the accessible name itself.
      */}
      <div className="flex flex-col gap-1.5 @2xl:col-span-2">
        <span className="text-sm font-medium">Banner</span>
        <ImageDropzone
          label="Banner"
          file={banner}
          onFile={setBanner}
          // `||`, not `??`: an absent preview has reached here as `""`, and a
          // nullish-only guard passes that through and shows no banner at all
          // for an event whose `banner_url` column is set.
          currentUrl={bannerPreviewUrl || event?.banner_url || null}
        />
        {errors.bannerUrl?.message ? (
          <span role="alert" className="text-xs text-destructive">
            {errors.bannerUrl.message}
          </span>
        ) : null}
      </div>

      <div className="@2xl:col-span-2">
        <Field label="Description" error={errors.description?.message}>
          {/*
            WYSIWYG on BOTH surfaces (spec 008 US4). The value is HTML and the
            server sanitises it on write, so a create and an edit now produce
            the same markup — before this merge, create wrote a plain textarea's
            text and only an edit could produce formatting.
          */}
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

      <div className="flex items-center justify-end gap-3 @2xl:col-span-2">
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            // `defaults` is recomputed from the `event` prop on every render and
            // the page refreshes after a save, so this is the LAST SAVED state
            // rather than the state at mount — which is what Cancel has to mean
            // on a form that stays open after writing.
            reset(defaults);
            resetOwnState();
            // A surface that can close, closes. The reset above still runs: the
            // create dialog keeps this component mounted, so a form left dirty
            // would come back dirty.
            onCancel?.();
          }}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting
            ? event
              ? "Saving…"
              : "Creating…"
            : event
              ? "Save changes"
              : "Create event"}
        </Button>
      </div>
    </form>
  );
}
