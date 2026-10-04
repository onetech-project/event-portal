"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";

import { GroupTitle } from "@/components/visitor/order/group-title";
import { HolderFields } from "@/components/visitor/order/holder-fields";
import { RegistrationSummary } from "@/components/visitor/order/registration-summary";
import { groupOrderSlots } from "@/components/visitor/order/slot-groups";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useGenders } from "@/hooks/ticket/useGenders";
import { useFormErrors } from "@/hooks/useFormErrors";
import { hasFieldErrors } from "@/lib/form-errors";
import { API_CODES } from "@/lib/api-client";
import { dobToIso } from "@/lib/order/dob";
import { queryKeys } from "@/lib/query-key";
import { THROTTLED } from "@/lib/ticket/availability";
import { formsSchema, type OrderFormsValues } from "@/schema/order/visitor";
import { startCheckout } from "@/services/payment/start-checkout";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * The registration phase of the order page (spec 011, superseding 008 US5):
 * ONE visitor card per slot GROUP and nothing else — there is no separate
 * buyer form. The topmost card's holder becomes the order's primary contact
 * (derived server-side from canonical slot order). Everything is submitted in
 * the single Continue to Payment call (Option B —
 * POST /ticket/checkout/:order_id), and nothing is persisted before it.
 *
 * That rule is about when details are SAVED, not about what a revisit shows
 * (spec 011 FR-030, clarified 2026-08-19). The call saves every holder before it
 * reaches the gateway and a gateway failure compensates nothing, so an order can
 * sit PENDING with its forms stored and no payment started. The cards therefore
 * render whatever the slots hold; only a slot that has never been filled comes
 * up empty.
 *
 * Spec 010: a bundle unit's slots collapse into ONE card titled with the
 * bundle's name; on submit the card's values fan out to one payload entry per
 * slot, so every ticket in the unit stores the same visitor and the wire
 * contract stays per-slot.
 *
 * The first card can apply its details to every other card (FR-037, clarified
 * 2026-09-27). It is a live mirror, not a one-off copy: while the switch is
 * on the other cards follow the first as the guest types and are locked, and
 * turning it off hands them back holding what was copied. The copies are real
 * form state, so validation, the fan-out below and the payload need no special
 * case.
 *
 * The pieces this used to hold inline now sit beside it, one per file
 * (frontend-architecture-refactor FR-033a): the schema in `schema/order/visitor.ts`, the four field
 * and heading components in `components/order/`, and the date and phone
 * helpers in `lib/order/`.
 */
export type { OrderFormsValues };

/*
  The error SLOTS a card renders (FR-016b), per PAYLOAD entry and under the API's
  own paths — `attendees[3].dob` — which `place` then moves onto the card that
  produced the entry.

  Deliberately NOT `attendees` as a prefix, which would claim everything beneath
  it. Two refusals name no input at all: `attendees` (the forms do not cover the
  order's tickets) and `attendees[i].id` (a slot that is not the order's). Until
  2026-09-17 both vanished — the form marked nothing and said nothing — and they
  are toasted now.
*/
const HOLDER_SLOTS = ["name", "email", "phone", "dob", "gender"] as const;

type HolderField = (typeof HOLDER_SLOTS)[number];

export function OrderForms({ order }: { order: TicketOrderDetail }) {
  // The action cannot refresh this: the order's live state is a client query,
  // and `revalidatePath` reaches only the server's own cache. Invalidating the
  // shared key here is what flips `payment_started` on the refetched order and
  // forwards the guest to the QR screen (FR-005b, FR-020).
  const queryClient = useQueryClient();
  // The gender master list (clarified 2026-08-05), fetched by the browser once
  // and held for the session (frontend-architecture-refactor FR-005a-ii). Every gender select on the
  // page shares that one entry, so the cost is one request per session rather
  // than a server round trip on every navigation that renders a form — and the
  // first of them shows the select's loading state rather than an empty control.
  const { data: genders = [], isPending: gendersLoading } = useGenders();

  // One card per group (spec 010): a bundle unit's slots share a single form.
  const groups = useMemo(() => groupOrderSlots(order.slots), [order.slots]);

  // Which card produced each payload entry. The wire contract stays one entry
  // per slot, each card fanning out to all of its slot ids, so a server path
  // indexes the fanned-out payload and has to be walked back to the card. Taken
  // from the groups that both the cards and their seeded `slot_ids` come from,
  // so it cannot disagree with the payload built from those ids.
  const payloadGroupIndex = useMemo(
    () =>
      groups.flatMap((group, groupIndex) =>
        group.slotIds.map(() => groupIndex),
      ),
    [groups],
  );
  const rendered = useMemo(
    () =>
      payloadGroupIndex.flatMap((_, index) =>
        HOLDER_SLOTS.map((field) => `attendees[${index}].${field}`),
      ),
    [payloadGroupIndex],
  );

  const {
    control,
    handleSubmit,
    getValues,
    setError,
    setValue,
    subscribe,
    trigger,
    // mode "onTouched" keeps isValid live for the button gate (FR-009) while
    // only showing a field's error once the guest has actually been in it.
    //
    // `isSubmitting` comes from the library too (FR-015b). The server's refusal
    // does not: it is split by `useFormErrors` below, because a refusal can name
    // things no input carries, and the library has nowhere to put those.
    // A second hook holding its own copy of "is this submitting" is two things
    // that can disagree while the guest is looking at the button — and the
    // guard it used to add is not needed here: the button is disabled for the
    // duration, and a second checkout is refused by the API with 409004, which
    // returns the QR already issued rather than starting a second payment.
    formState: { errors, isValid, isSubmitting },
  } = useForm<OrderFormsValues>({
    resolver: zodResolver(formsSchema),
    mode: "onTouched",
    // Seeded from whatever the order already holds (FR-030, clarified
    // 2026-08-19). The presence of stored details is the ONLY condition — this
    // never inspects why the guest came back, because the case it exists for
    // (a checkout whose forms saved and whose gateway leg then failed) reports
    // payment_started false and is indistinguishable from a plain reload.
    //
    // Seeded ONCE, and deliberately so: useForm captures defaultValues at mount,
    // and OrderForms only mounts with data in hand. Do NOT add an effect that
    // resets the form when `order` changes, and do NOT switch to RHF's `values`
    // prop — the order is re-read on every window focus and reconnect, so either
    // would wipe a guest's typing on their way back from their banking app
    // (FR-032).
    defaultValues: {
      attendees: groups.map((group) => ({
        slot_ids: group.slotIds,
        ...group.seed,
      })),
    },
  });

  // "Apply these details to all tickets", offered on the first card.
  const [applyToAll, setApplyToAll] = useState(false);

  // While on, the first card's edits are carried into the others as they
  // happen. A subscription to the form's store rather than an effect over
  // watched values: nothing here renders from it.
  useEffect(() => {
    if (!applyToAll) return;
    return subscribe({
      name: "attendees.0",
      formState: { values: true },
      // Only a NAMED change to a first-card field. The store also signals
      // validation updates with no name at all, and the copy's own validation
      // is one of them — reacting to those would copy forever.
      callback: ({ name }) => {
        const field = /^attendees\.0\.(\w+)$/.exec(name ?? "")?.[1];
        if (isHolderField(field))
          copyFirstCard({ getValues, setValue }, [field]);
      },
    });
  }, [applyToAll, subscribe, getValues, setValue]);

  function handleApplyToAll(next: boolean) {
    setApplyToAll(next);
    // Turning it off leaves the copies where they are, as a starting point.
    if (next) copyFirstCard({ getValues, setValue }, HOLDER_SLOTS);
  }

  const refusal = useFormErrors({
    rendered,
    // Server paths index the fanned-out payload (attendees[3].dob) — remap onto
    // the visible card, then rewrite to RHF's attendees.0.dob.
    //
    // While the other cards mirror the first, everything lands on the first:
    // a locked card cannot be edited, and the first card is where the fix is
    // made. The case that needs it is real — the first card restored holding a
    // gender retired since, which the server accepts only on the slot that
    // already holds it (FR-031), so every copy of it is refused.
    place: (field, message) =>
      setError(
        cardPath(
          field,
          applyToAll ? payloadGroupIndex.map(() => 0) : payloadGroupIndex,
        ),
        { type: "server", message },
      ),
  });

  const onSubmit = handleSubmit(async (values) => {
    // The wire contract stays one entry per slot: each card fans out to all of
    // its slot ids with identical values, and `payloadGroupIndex` above says
    // which card produced each entry so server errors can find their way back.
    const attendees = values.attendees.flatMap((entry) =>
      entry.slot_ids.map((slotId) => ({
        id: slotId,
        name: entry.name,
        email: entry.email,
        phone: entry.phone,
        // The schema has proven the DD/MM/YYYY value converts; the wire
        // contract stays ISO.
        dob: dobToIso(entry.dob) ?? entry.dob,
        // The field holds the id as a string because the Select exchanges
        // strings; the wire takes the number (spec 011 FR-034).
        gender_id: Number(entry.gender),
      })),
    );

    // Spec 011: no buyer_* fields — the server derives the primary contact from
    // the topmost form via canonical slot order.
    const result = await startCheckout(order.order_id, { attendees });
    if (result.status === "success") {
      // Success flips payment_started on the refetched order; the page
      // re-renders into the QR phase on its own.
      await queryClient.invalidateQueries({
        queryKey: queryKeys.order(order.order_id),
      });
      return;
    }

    // 400001 with a field map is split: what a card renders lands on its input,
    // and the rest — `attendees`, `attendees[i].id`, and the message with them —
    // is toasted (FR-016b).
    //
    // Anything else is shown whole: the guest cannot fix it by editing a form,
    // so pointing at an input would be misleading.
    const perField =
      result.code === API_CODES.validation && hasFieldErrors(result);
    refusal.apply(
      perField
        ? result
        : {
            ...result,
            fieldErrors: undefined,
            message: checkoutErrorMessage(result),
          },
    );
  });

  return (
    <form
      // Cleared as the submission STARTS, before the form's own validation
      // runs: a stale "sold out" left over a corrected form is worse than none,
      // and a press refused by the client must not keep showing it either.
      onSubmit={(event) => {
        refusal.clear();
        return onSubmit(event);
      }}
      aria-label="Visitor registration"
      className="space-y-6"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-6">
          {groups.map((group, index) => {
            const locked = applyToAll && index > 0;
            return (
              <Card key={group.key}>
                <CardHeader className="flex flex-wrap-reverse items-center justify-between gap-2 min-w-0">
                  <GroupTitle group={group} />
                  {/* FR-011 (clarified 2026-08-06): the delivery notice rides the
                  FIRST card only, top right of its header (Figma 206-1804). */}
                  {index === 0 ? (
                    <Badge className="ml-auto h-fit bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">
                      <Info aria-hidden className="size-3.5" />
                      The invoice and e-ticket will be sent via email
                    </Badge>
                  ) : null}
                </CardHeader>
                <CardContent className="grid gap-4 sm:grid-cols-2">
                  <HolderFields
                    control={control}
                    fields={{
                      name: `attendees.${index}.name`,
                      email: `attendees.${index}.email`,
                      phone: `attendees.${index}.phone`,
                      gender: `attendees.${index}.gender`,
                      dob: `attendees.${index}.dob`,
                    }}
                    // A locked copy says nothing: the first card holds the same
                    // value and shows the same message, once.
                    errors={
                      locked
                        ? {}
                        : {
                            name: errors.attendees?.[index]?.name?.message,
                            email: errors.attendees?.[index]?.email?.message,
                            phone: errors.attendees?.[index]?.phone?.message,
                            gender: errors.attendees?.[index]?.gender?.message,
                            dob: errors.attendees?.[index]?.dob?.message,
                          }
                    }
                    genders={genders}
                    gendersLoading={gendersLoading}
                    // A copy of a retired gender needs the first card's (id, name)
                    // pair to be labelled at all (FR-031, FR-035).
                    heldGender={
                      locked ? groups[0].seed.heldGender : group.seed.heldGender
                    }
                    locked={locked}
                  />
                  {index === 0 && groups.length > 1 ? (
                    <label className="flex items-center gap-3 text-sm cursor-pointer sm:col-span-2">
                      <Switch
                        checked={applyToAll}
                        onCheckedChange={handleApplyToAll}
                        className="data-checked:bg-brand"
                      />
                      <span>Apply these details to all tickets</span>
                    </label>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>

        <RegistrationSummary
          order={order}
          submitting={isSubmitting}
          canSubmit={isValid}
          onBlockedClick={() => void trigger()}
        />
      </div>
    </form>
  );
}

/**
 * Writes the first card's values into every other card. Skips a value the card
 * already holds, so an edit costs one validation per card that actually changed.
 *
 * `shouldValidate` so a copy leaves each card's errors describing its values:
 * they are hidden while the card is locked, and truthful once it is unlocked.
 */
function copyFirstCard(
  {
    getValues,
    setValue,
  }: Pick<UseFormReturn<OrderFormsValues>, "getValues" | "setValue">,
  fields: readonly HolderField[],
) {
  const [first, ...others] = getValues("attendees");
  others.forEach((card, offset) => {
    for (const field of fields) {
      if (card[field] === first[field]) continue;
      setValue(`attendees.${offset + 1}.${field}`, first[field], {
        shouldValidate: true,
      });
    }
  });
}

function isHolderField(field: string | undefined): field is HolderField {
  return HOLDER_SLOTS.some((slot) => slot === field);
}

/**
 * A server path, moved onto the card that produced its payload entry and written
 * the way the form library addresses it: `attendees[3].dob` → `attendees.0.dob`
 * when entry 3 came from the first card.
 */
function cardPath(
  field: string,
  payloadGroupIndex: readonly number[],
): keyof OrderFormsValues {
  return field
    .replace(/^attendees\[(\d+)\]/, (match, index) => {
      const groupIndex = payloadGroupIndex[Number(index)];
      return groupIndex === undefined ? match : `attendees[${groupIndex}]`;
    })
    .replace(/\[(\d+)\]/g, ".$1") as keyof OrderFormsValues;
}

/** Words a non-field checkout failure for the guest. */
function checkoutErrorMessage(error: {
  code?: number;
  message?: string;
}): string {
  if (error.code === API_CODES.termsNotRecorded) {
    return "Your Terms & Conditions agreement was not recorded. Please go back and book again.";
  }
  if (error.code === API_CODES.orderExpired) {
    return "This order has expired. Please book again.";
  }
  if (error.code === API_CODES.paymentInitiationFailed) {
    return "We could not start the payment with the provider. Your details are saved — please try again.";
  }
  // One sentence for a throttled request wherever it appears (spec 013
  // FR-012a), which is only achievable if it is written once.
  if (error.code === API_CODES.rateLimited) {
    return THROTTLED.body;
  }
  // The action already worded the rest — `actionFailure` passes the server's own
  // sentence through for the codes a guest can act on.
  return error.message ?? "Something went wrong. Please try again.";
}
