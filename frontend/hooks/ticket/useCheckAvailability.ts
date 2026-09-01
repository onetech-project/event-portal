"use client";

import { useMutation } from "@tanstack/react-query";

import { apiFetch } from "@/lib/client/api";
import type {
  AvailabilityDecision,
  CheckoutItemInput,
} from "@/types/ticket/selection";

/**
 * Confirms the selection can still be bought, on the "Buy Ticket" press
 * (POST /ticket/availability, spec 013) — before the Terms & Conditions gate
 * opens, so a guest never reads a document for a purchase that cannot happen.
 *
 * The answer is advisory: it reserves nothing and creates no order, and a
 * refusal comes back as a 200 with `available: false` rather than as an error,
 * because it is a correct answer to a well-formed question. Only a malformed
 * request throws.
 */
export function useCheckAvailability() {
  return useMutation({
    // This application's own endpoint, and a GET (frontend-architecture-refactor FR-001, FR-006d):
    // the question changes nothing, so it is a read, and the upstream POST is
    // an API detail rather than something this side has to mirror.
    mutationFn: (body: { event_id: string; items: CheckoutItemInput[] }) =>
      apiFetch<AvailabilityDecision>(
        `/api/availability?event_id=${encodeURIComponent(body.event_id)}&items=${encodeURIComponent(JSON.stringify(body.items))}`,
      ),
    // Same reasoning as the booking action: a retry on an ambiguous transport
    // failure doubles the load on an endpoint whose answer is stale the moment
    // it lands.
    retry: false,
  });
}
