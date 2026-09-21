"use client";

import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { FeeAdminView } from "@/types/payment/fee";
import { useFormErrors } from "@/hooks/useFormErrors";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import {
  saveFee,
  type FeeForm as FeeValues,
} from "@/services/payment/save-fee";
import { saveEventFee } from "@/services/payment/save-event-fee";

import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";

/** "11.00" → "11", "2.50" → "2.5" for display and for the edit input. */
export function trimPercent(value: string): string {
  const n = Number(value);
  return Number.isNaN(n) ? value : String(n);
}

/*
  The names this form has an error SLOT for (FR-016b). `is_active` is a checkbox
  with none, and `position` is not on the form at all, so a refusal under either
  — or under any name the API spells differently — goes to the form's alert.
*/
const RENDERED = ["name", "fee_type", "value"] as const;

/**
 * The create form, or the edit form for the row named in the address.
 *
 * No resolver: every rule about a fee — which types exist, what a percentage may
 * be, whether a position collides — belongs to the API, and a local copy would
 * give two answers to one question. React Hook Form still owns the form state
 * (frontend-architecture-refactor FR-015); what it does not own here is the validation.
 */
export function FeeForm({
  fee,
  onDone,
}: {
  fee: FeeAdminView | null;
  onDone: () => void;
}) {
  /*
    Which scope this form writes (spec 027 FR-228), read from the address since
    spec 030.

    NULL — a Super Admin screen naming no event — writes a GLOBAL fee through
    `/super-admin/fees`, which is what the standalone platform-fees page does.
    An event surface writes an EVENT fee on that event's detail tab.

    ONE FORM RATHER THAN TWO. Every rule it renders — which types exist, what a
    percentage may be — is identical at both scopes; only the endpoint differs.
    A forked copy would drift on the fields and leave the scopes validating
    differently for no reason anyone could state.
  */
  const surface = useStaffEventSurface({ optional: true });
  const router = useRouter();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FeeValues>({
    defaultValues: {
      name: fee?.name ?? "",
      fee_type: fee?.fee_type ?? "PERCENT",
      value: fee ? trimPercent(fee.value) : "",
      position: fee?.position ?? 0,
      is_active: fee?.is_active ?? true,
    },
  });

  const refusal = useFormErrors({
    rendered: RENDERED,
    place: (name, sentence) =>
      setError(name as keyof FeeValues, { type: "server", message: sentence }),
  });

  // `useWatch` rather than the form's `watch`, which cannot be memoized safely
  // and so re-renders this component on every keystroke in any field.
  const feeType = useWatch({ control, name: "fee_type" });

  const onSubmit = handleSubmit(async (values) => {
    refusal.clear();
    const result = surface
      ? await saveEventFee(surface, values, fee?.id)
      : await saveFee(values, fee?.id);
    // The keys the action named (FR-005b-i). A no-op on failure.
    applyInvalidations(result);

    if (result.status === "success") {
      // Kept BESIDE `applyInvalidations`, not instead of it: invalidation
      // refreshes the hydrated list, and this refreshes what the page still
      // renders as a server prop. The two cover different halves (FR-005b-i).
      router.refresh();
      onDone();
      return;
    }

    // What lands on an input goes there; the message, and a field error under
    // a name this form has no slot for, go to the alert below (FR-016b).
    refusal.apply(result);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {fee
            ? `Edit ${fee.name}`
            : surface
              ? "New fee for this event"
              : "New platform fee"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          <FormErrorAlert errors={refusal.unplaced} />

          <Field label="Name" error={errors.name?.message}>
            <Input placeholder="PPN" {...register("name")} />
          </Field>

          <Field label="Type" error={errors.fee_type?.message}>
            <Controller
              control={control}
              name="fee_type"
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(next) => field.onChange(next ?? "PERCENT")}
                >
                  <SelectTrigger aria-label="Fee type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="PERCENT">Percent of subtotal</SelectItem>
                    <SelectItem value="FIXED">Fixed amount</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </Field>

          <Field
            label={feeType === "PERCENT" ? "Percentage" : "Amount (Rp)"}
            error={errors.value?.message}
          >
            <Input
              inputMode="decimal"
              placeholder={feeType === "PERCENT" ? "11" : "1200"}
              {...register("value")}
            />
          </Field>

          <label className="flex items-center gap-2 text-sm">
            <Controller
              control={control}
              name="is_active"
              render={({ field }) => (
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(checked) =>
                    field.onChange(checked === true)
                  }
                />
              )}
            />
            Active — applied to new bookings
          </label>

          <div className="flex gap-2">
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving…" : fee ? "Save changes" : "Add fee"}
            </Button>
            {fee ? (
              <Button type="button" variant="ghost" onClick={onDone}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
