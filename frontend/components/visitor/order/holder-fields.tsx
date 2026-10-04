"use client";

import {
  Controller,
  type Control,
  type FieldPath,
  type FieldValues,
} from "react-hook-form";

import { PhoneInput } from "@/components/shared/phone-input";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { genderLabel } from "@/lib/holder-fields";
import type { GenderOption } from "@/types/order/visitor";

/**
 * The identity of one ticket holder — name, email, phone, gender, date of birth.
 *
 * ONE component, rendered by both surfaces that collect this: the booking flow's
 * per-attendee cards and the free registration form (spec 022). They previously
 * shared only their validation rules (`lib/holder-fields.ts`) while duplicating
 * the markup, which is precisely where two screens drift — a label, a
 * placeholder or a field order corrected on one stayed wrong on the other, and
 * nothing failed to say so.
 *
 * Generic over the form's shape rather than tied to one, because the two callers
 * address these fields differently: booking writes `attendees.3.email`, and
 * registration writes a flat `email`. The paths are passed in, so neither caller
 * has to bend its schema to the other's.
 *
 * Every field goes through a `Controller`, including the two that could have used
 * `register`. Uniformity is the point: the phone and DOB inputs MUST be
 * controlled — their masks are what RHF validates and submits — and a mixed
 * approach invites the next field to be added the wrong way.
 *
 * `locked` disables the INPUTS, not the fields. RHF's own `disabled` (on a
 * Controller or in `register`) drops the field from the submitted values, and a
 * locked card is one whose values are being written for it — the booking flow's
 * "apply to all tickets" mirror — so they must still be submitted. The DOM
 * attribute stops the guest editing and leaves the form state alone.
 */
export function HolderFields<T extends FieldValues>({
  control,
  fields,
  errors,
  genders,
  gendersLoading = false,
  heldGender,
  locked = false,
}: {
  control: Control<T>;
  /** Where each value lives in the caller's own form shape. */
  fields: {
    name: FieldPath<T>;
    email: FieldPath<T>;
    phone: FieldPath<T>;
    gender: FieldPath<T>;
    dob: FieldPath<T>;
  };
  /** Already-resolved messages: the two callers index their errors differently. */
  errors: {
    name?: string;
    email?: string;
    phone?: string;
    gender?: string;
    dob?: string;
  };
  genders: GenderOption[] | undefined;
  /** True while the master list's one fetch of the session is in flight. */
  gendersLoading?: boolean;
  /**
   * The gender this card already holds, as (id, name). Needed only when that
   * entry has since been retired — the active master list no longer carries it,
   * so its display name cannot be looked up (spec 011 FR-031, FR-035).
   */
  heldGender?: { id: number; name: string };
  /** Shown but not editable: the card's values are being written for it. */
  locked?: boolean;
}) {
  return (
    <>
      <div className="sm:col-span-2">
        <Field label="Full name" required error={errors.name}>
          <Controller
            control={control}
            name={fields.name}
            render={({ field }) => (
              <Input
                className="h-auto px-3 py-4"
                placeholder="As written on ID card"
                value={(field.value as string) ?? ""}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                disabled={locked}
                ref={field.ref}
              />
            )}
          />
        </Field>
      </div>

      <Field label="Email address" required error={errors.email}>
        <Controller
          control={control}
          name={fields.email}
          render={({ field }) => (
            <Input
              className="h-auto px-3 py-4"
              placeholder="name@example.com"
              value={(field.value as string) ?? ""}
              onChange={field.onChange}
              onBlur={field.onBlur}
              name={field.name}
              disabled={locked}
              ref={field.ref}
            />
          )}
        />
      </Field>

      <Field label="Phone number" required error={errors.phone}>
        <PhoneField control={control} name={fields.phone} locked={locked} />
      </Field>

      <Field label="Gender" required error={errors.gender}>
        <GenderSelect
          control={control}
          name={fields.gender}
          options={genders}
          loading={gendersLoading}
          held={heldGender}
          locked={locked}
        />
      </Field>

      <Field label="Date of birth" required error={errors.dob}>
        <DobInput control={control} name={fields.dob} locked={locked} />
      </Field>
    </>
  );
}

/**
 * A gender select fed by the master list (GET /ticket/genders). The design
 * system Select holds its own value rather than exposing a native input, so it
 * goes through a Controller instead of register().
 *
 * The value exchanged is the master entry's IDENTIFIER, stringified because the
 * Select deals in strings (spec 011 FR-034). The NAME is only ever rendered.
 *
 * The master list serves ACTIVE genders only, while a slot keeps whatever gender
 * it was saved with — deactivating an entry never rewrites a stored reference.
 * So a restored card can hold a value this list does not offer, and a select can
 * only show a value it has an option for. FR-031: the held value is added to
 * THIS card's options so it displays, and to no other card's.
 *
 * That widening needs the retired entry's NAME, which the active master list by
 * definition does not have — which is why `held` carries the (id, name) pair the
 * readback supplies (FR-035) rather than just the id. Under the old name-based
 * wire the name was self-sufficient and no such pair was needed; it is the one
 * place the move to identifiers cost something rather than simplifying.
 */
function GenderSelect<T extends FieldValues>({
  control,
  name,
  options,
  loading = false,
  held,
  locked = false,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  options: GenderOption[] | undefined;
  /**
   * The list is fetched by the browser once per session (FR-005a-ii), so the
   * first form of a session renders before it arrives. Saying so beats an empty
   * control, which reads as a select with nothing to choose.
   */
  loading?: boolean;
  held?: { id: number; name: string };
  locked?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => {
        const value = field.value === "" ? null : (field.value as string);
        const choices = optionsIncluding(options, held, value);
        return (
          <Select value={value} onValueChange={(v) => field.onChange(v ?? "")}>
            <SelectTrigger
              aria-label="Gender"
              disabled={loading || locked}
              data-loading={loading ? "" : undefined}
              className="px-3 py-4 w-full data-[size=default]:h-fit "
            >
              {/* The trigger shows the human label, never the submitted id. */}
              <SelectValue>
                {(current: string | null) => {
                  if (loading) return "Loading…";
                  if (current === null) return "Select";
                  const match = choices.find((o) => String(o.id) === current);
                  // A value with no matching option cannot be labelled — which
                  // is precisely why the readback carries the name alongside the
                  // id (FR-035) and why `held` is threaded down here.
                  return match ? genderLabel(match.name) : "Select";
                }}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              {choices.map((option) => (
                <SelectItem
                  key={option.id}
                  value={String(option.id)}
                  className="p-3"
                >
                  {genderLabel(option.name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        );
      }}
    />
  );
}

/**
 * The offered genders, plus `held` when it is set and the list does not already
 * contain it (FR-031). Returns the master list untouched in every ordinary case,
 * so the widening costs nothing on a card holding an active gender.
 *
 * The widening tracks the LIVE field value rather than the seed, which is what
 * makes the retired option leave the list the moment the guest picks something
 * else — a list widened from the seed would keep offering it forever.
 */
function optionsIncluding(
  options: GenderOption[] | undefined,
  held: { id: number; name: string } | undefined,
  current: string | null,
): GenderOption[] {
  const list = options ?? [];
  if (!held) return list;
  // Tracks the LIVE field value, not the seed: once the guest picks something
  // else the retired option leaves the list and cannot be chosen again (FR-031).
  if (String(held.id) !== current) return list;
  if (list.some((option) => option.id === held.id)) return list;
  return [...list, held];
}

/**
 * Phone, bound to react-hook-form.
 *
 * The FIELD itself is `components/shared/phone-input.tsx` — the mask, the tel
 * keyboard and the placeholder moved there on 2026-09-08 when the staff create
 * and edit dialogs needed the same control (spec 027 FR-181). What stays here is
 * the `Controller` binding, because that is the only part specific to this form:
 * the shared component takes `value` and `onChange`, so the admin console can
 * use it without adopting react-hook-form to do so.
 *
 * Controlled through a Controller so the MASKED value is what RHF validates and
 * submits, rather than the raw keystrokes.
 */
function PhoneField<T extends FieldValues>({
  control,
  name,
  locked = false,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  locked?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <PhoneInput
          className="h-auto px-3 py-4"
          value={(field.value as string) ?? ""}
          onChange={field.onChange}
          onBlur={field.onBlur}
          name={field.name}
          disabled={locked}
          ref={field.ref}
        />
      )}
    />
  );
}

/**
 * Date of birth as DD/MM/YYYY text — no native calendar control (clarified
 * 2026-08-06). The mask feeds the slashes in as the guest types digits, which is
 * what lets the numeric mobile keypad (no "/" key) still produce the format.
 * Controlled through a Controller so the masked value is what RHF validates.
 *
 * `type="text"`, and it has to stay that way. Two independent reasons:
 *
 * - A native `type="date"` holds ONLY `YYYY-MM-DD`; anything else is sanitised
 *   to the empty string. `dobSchema`, `dobToIso` and the server all speak
 *   DD/MM/YYYY, so the masked value written back would blank the field the
 *   instant the guest completed a date.
 * - Its calendar button cannot be hidden in Firefox at all. There is no
 *   `::-moz-` counterpart to `::-webkit-calendar-picker-indicator` and
 *   `::picker-icon` is unimplemented there (Bugzilla 1830890), so the control
 *   would look like a different field per browser.
 */
function DobInput<T extends FieldValues>({
  control,
  name,
  locked = false,
}: {
  control: Control<T>;
  name: FieldPath<T>;
  locked?: boolean;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Input
          className="h-auto px-3 py-4"
          type="text"
          placeholder="DD/MM/YYYY"
          inputMode="numeric"
          maxLength={10}
          value={(field.value as string) ?? ""}
          onChange={(event) => field.onChange(maskDob(event.target.value))}
          onBlur={field.onBlur}
          name={field.name}
          disabled={locked}
          ref={field.ref}
        />
      )}
    />
  );
}

/** Keeps only digits and re-inserts the slashes: "31121999" → "31/12/1999". */
function maskDob(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
    .filter((part) => part !== "")
    .join("/");
}
