"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useMemo } from "react";
import { useForm } from "react-hook-form";

import { GroupTitle } from "@/components/visitor/order/group-title";
import { HolderFields } from "@/components/visitor/order/holder-fields";
import { RegistrationSummary } from "@/components/visitor/order/registration-summary";
import { groupOrderSlots } from "@/components/visitor/order/slot-groups";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import { useGenders } from "@/hooks/ticket/useGenders";
import { API_CODES } from "@/lib/api-client";
import { dobToIso } from "@/lib/order/dob";
import { queryKeys } from "@/lib/query-key";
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
 * The pieces this used to hold inline now sit beside it, one per file
 * (frontend-architecture-refactor FR-033a): the schema in `schema/order/visitor.ts`, the four field
 * and heading components in `components/order/`, and the date and phone
 * helpers in `lib/order/`.
 */
export type { OrderFormsValues };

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

  const {
    control,
    handleSubmit,
    setError,
    trigger,
    // mode "onTouched" keeps isValid live for the button gate (FR-009) while
    // only showing a field's error once the guest has actually been in it.
    //
    // `isSubmitting` and the root error come from the library too (FR-015b).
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

  const onSubmit = handleSubmit(async (values) => {
    // The wire contract stays one entry per slot: each card fans out to all of
    // its slot ids with identical values, and payloadGroupIndex remembers which
    // card produced each entry so server errors can find their way back.
    const payloadGroupIndex: number[] = [];
    const attendees = values.attendees.flatMap((entry, groupIndex) =>
      entry.slot_ids.map((slotId) => {
        payloadGroupIndex.push(groupIndex);
        return {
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
        };
      }),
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

    // 400001 carries a field→message map as data; mark the exact inputs.
    if (
      result.code === API_CODES.validation &&
      typeof result.data === "object" &&
      result.data !== null
    ) {
      for (const [field, message] of Object.entries(
        result.data as Record<string, string>,
      )) {
        // Server paths index the fanned-out payload (attendees[3].dob) —
        // remap onto the visible card, then rewrite to RHF's attendees.0.dob.
        const rhfPath = field
          .replace(/^attendees\[(\d+)\]/, (match, index) => {
            const groupIndex = payloadGroupIndex[Number(index)];
            return groupIndex === undefined
              ? match
              : `attendees[${groupIndex}]`;
          })
          .replace(/\[(\d+)\]/g, ".$1") as keyof OrderFormsValues;
        setError(rhfPath, { type: "server", message });
      }
      return;
    }

    // Anything that is not a per-field validation failure is shown whole: the
    // guest cannot fix it by editing a form, so pointing at an input would be
    // misleading. `root` rather than a field, and rather than component state,
    // because the library clears root errors on the next submission by itself
    // — a stale "sold out" left over a corrected form is worse than none.
    setError("root.serverError", {
      type: String(result.code ?? "error"),
      message: checkoutErrorMessage(result),
    });
  });

  return (
    <form
      onSubmit={onSubmit}
      aria-label="Visitor registration"
      className="space-y-6"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-6">
          {errors.root?.serverError?.message ? (
            <StatusAlert>{errors.root.serverError.message}</StatusAlert>
          ) : null}

          {groups.map((group, index) => (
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
                  errors={{
                    name: errors.attendees?.[index]?.name?.message,
                    email: errors.attendees?.[index]?.email?.message,
                    phone: errors.attendees?.[index]?.phone?.message,
                    gender: errors.attendees?.[index]?.gender?.message,
                    dob: errors.attendees?.[index]?.dob?.message,
                  }}
                  genders={genders}
                  gendersLoading={gendersLoading}
                  heldGender={group.seed.heldGender}
                />
              </CardContent>
            </Card>
          ))}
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
  if (error.code === API_CODES.rateLimited) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  // The action already worded the rest — `actionFailure` passes the server's own
  // sentence through for the codes a guest can act on.
  return error.message ?? "Something went wrong. Please try again.";
}
