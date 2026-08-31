"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { adminFetch, adminFetchBlob, ApiError, apiFetch } from "./api-client";
import { downloadFilename, saveBlob } from "./download";
import type {
  EventOption,
  ListParams,
  Page,
  AttendeeSummary,
  AvailabilityDecision,
  BookResponse,
  CheckoutItemInput,
  EventTerms,
  EventAdminDetail,
  EventAdminView,
  EventDetail,
  EventSummary,
  FeeAdminView,
  GenderOption,
  LoginResponse,
  MarkUsedResponse,
  OrderSummary,
  PackageAdminView,
  PackageSummary,
  CheckoutQRResponse,
  PublicResendResponse,
  PublicTicket,
  PaymentNotification,
  PaymentOrderHold,
  ResendResponse,
  SocialPlatform,
  TicketOrderDetail,
  TicketTypeAdminView,
  TicketTypeSummary,
  ValidationResult,
  RegistrationPrereqs,
  RegistrationSubmission,
} from "./types";

/**
 * Query keys, kept in one place so a mutation can invalidate exactly what it
 * changed rather than blowing away the whole cache.
 */
export const queryKeys = {
  events: ["events"] as const,
  event: (slug: string) => ["events", slug] as const,
  eventTicketTypes: (slug: string) => ["events", slug, "ticket-types"] as const,
  eventPackages: (slug: string) => ["events", slug, "packages"] as const,
  eventTerms: (slug: string) => ["events", slug, "terms"] as const,
  registrationPrereqs: (slug: string, ticketTypeId: string) =>
    ["registration", slug, ticketTypeId] as const,
  ticket: (code: string) => ["tickets", code] as const,
  order: (orderNumber: string) => ["orders", orderNumber] as const,
  genders: ["genders"] as const,
  socialPlatforms: ["admin", "social-media"] as const,
  // Paged list keys carry their page and size. Omitting them would serve page 1's
  // rows for page 2 out of the client cache, with the server never consulted.
  adminEvents: (params?: ListParams) =>
    ["admin", "events", params?.page ?? null, params?.pageSize ?? null] as const,
  /** The whole catalogue in selector form — not a page, so it has no paging key. */
  adminEventOptions: ["admin", "events", "options"] as const,
  adminEvent: (id: string) => ["admin", "events", id] as const,
  adminTicketTypes: (eventId: string) => ["admin", "ticket-types", eventId] as const,
  adminPackages: (eventId: string) => ["admin", "packages", eventId] as const,
  adminFees: (params?: ListParams) =>
    ["admin", "fees", params?.page ?? null, params?.pageSize ?? null] as const,
  // `search` is part of the key, not a detail: omitting it would serve one
  // operator search's cached page as the answer to a different one.
  adminOrders: (status?: string, eventId?: string, search?: string, params?: ListParams) =>
    [
      "admin",
      "orders",
      status ?? null,
      eventId ?? null,
      search ?? null,
      params?.page ?? null,
      params?.pageSize ?? null,
    ] as const,
  adminAttendees: (
    orderId?: string,
    eventId?: string,
    search?: string,
    params?: ListParams,
  ) =>
    [
      "admin",
      "attendees",
      orderId ?? null,
      eventId ?? null,
      search ?? null,
      params?.page ?? null,
      params?.pageSize ?? null,
    ] as const,
  adminOrderNotifications: (orderId: string) =>
    ["admin", "payment", orderId, "notifications"] as const,
  adminOrderHolds: (orderId: string) =>
    ["admin", "payment", orderId, "holds"] as const,
};

/**
 * Adds paging to an outgoing list request.
 *
 * Always explicit, never left to the server's default: the client's default and
 * the server's are two separate constants, and a request that relies on them
 * agreeing breaks quietly the day one is retuned.
 */
function appendPaging(params: URLSearchParams, paging?: ListParams): void {
  if (!paging) return;
  params.set("page", String(paging.page));
  params.set("page_size", String(paging.pageSize));
}

/** The same, for endpoints with no filters of their own. */
function pageQuery(paging?: ListParams): string {
  const params = new URLSearchParams();
  appendPaging(params, paging);
  const query = params.toString();
  return query ? `?${query}` : "";
}

// --- Guest ----------------------------------------------------------------

/**
 * The gender master list (GET /ticket/genders) the registration forms build
 * their options from — the set is data, not code (clarified 2026-08-05).
 */
export function useGenders() {
  return useQuery({
    queryKey: queryKeys.genders,
    queryFn: () => apiFetch<GenderOption[]>("/ticket/genders"),
    // Master data: changes only when an admin edits the table.
    staleTime: Infinity,
  });
}

export function usePublishedEvents() {
  return useQuery({
    queryKey: queryKeys.events,
    queryFn: () => apiFetch<EventSummary[]>("/event"),
  });
}

/** Content-only detail (clarification 2026-08-05) — no ticket/package data. */
export function useEventBySlug(slug: string) {
  return useQuery({
    queryKey: queryKeys.event(slug),
    queryFn: () => apiFetch<EventDetail>(`/event/${encodeURIComponent(slug)}`),
    enabled: slug !== "",
  });
}

/**
 * Live sellable ticket types for the selection page only. apiFetch already
 * sends no-store — quota is live inventory.
 */
export function useEventTicketTypes(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventTicketTypes(slug),
    queryFn: () => apiFetch<TicketTypeSummary[]>(`/ticket/${encodeURIComponent(slug)}`),
    enabled: slug !== "",
  });
}

/** Active packages with derived availability, selection page only. */
export function useEventPackages(slug: string) {
  return useQuery({
    queryKey: queryKeys.eventPackages(slug),
    queryFn: () => apiFetch<PackageSummary[]>(`/packages/${encodeURIComponent(slug)}`),
    enabled: slug !== "",
  });
}

/**
 * The event's current Terms & Conditions, fetched when the dialog opens.
 *
 * No retry: an event without authored terms answers 404002 every time, and the
 * dialog words that case rather than spinning.
 */
export function useEventTerms(slug: string, enabled: boolean = true) {
  return useQuery({
    queryKey: queryKeys.eventTerms(slug),
    queryFn: () =>
      apiFetch<EventTerms>(`/ticket/terms-condition/${encodeURIComponent(slug)}`),
    enabled: enabled && slug !== "",
    retry: false,
  });
}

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
    mutationFn: (body: { event_id: string; items: CheckoutItemInput[] }) =>
      apiFetch<AvailabilityDecision>("/ticket/availability", { method: "POST", body }),
    // Same reasoning as useBookOrder: a retry on an ambiguous transport failure
    // doubles the load on an endpoint whose answer is stale the moment it lands.
    retry: false,
  });
}

/**
 * Books the selection on the T&C "Agree" click (POST /ticket/book): creates
 * the PENDING order and locks the seats for an hour. No payment involvement.
 */
export function useBookOrder() {
  return useMutation({
    mutationFn: (body: { event_id: string; items: CheckoutItemInput[] }) =>
      apiFetch<BookResponse>("/ticket/book", { method: "POST", body }),
    // A retry could double-book seats the first attempt already holds.
    retry: false,
  });
}

/**
 * Records the T&C agreement on a booked order — the second half of the same
 * Agree click. Idempotent server-side, so the dialog's retry path is safe.
 */
export function useRecordAgreement() {
  return useMutation({
    mutationFn: ({
      orderId,
      eventTermsId,
      eventTermsUpdatedAt,
    }: {
      orderId: string;
      eventTermsId: string;
      /**
       * The VERSION read, which is what actually detects a mid-flow edit.
       *
       * The id alone cannot: an admin edit overwrites the terms row in place and
       * preserves its id, so the id comparison this endpoint shipped with could
       * never fire for the case it existed to catch (spec 022 fixed both sides).
       */
      eventTermsUpdatedAt: string | null;
    }) =>
      apiFetch<void>(`/ticket/terms-condition/${encodeURIComponent(orderId)}`, {
        method: "POST",
        body: {
          agreed: true,
          event_terms_id: eventTermsId,
          event_terms_updated_at: eventTermsUpdatedAt,
        },
      }),
  });
}

// --- Free registration (spec 022) -----------------------------------------

/**
 * What the registration form needs to render, and whether it may render at all
 * (GET /ticket/register/:ticketTypeId?slug=…).
 *
 * No retry: every refusal — unknown type, a purchasable one, a closed window, no
 * places left — is a settled 404 that will answer identically next time, and
 * retrying an unauthenticated endpoint gains nothing but load.
 */
export function useRegistrationPrereqs(slug: string, ticketTypeId: string) {
  return useQuery({
    queryKey: queryKeys.registrationPrereqs(slug, ticketTypeId),
    queryFn: () =>
      apiFetch<RegistrationPrereqs>(
        `/ticket/register/${encodeURIComponent(ticketTypeId)}?slug=${encodeURIComponent(slug)}`,
      ),
    enabled: slug !== "" && ticketTypeId !== "",
    retry: false,
  });
}

/**
 * Submits the registration (POST /ticket/register/:ticketTypeId).
 *
 * `retry: false` for the same reason as useBookOrder: an automatic retry on an
 * ambiguous transport failure could register the same person twice. The
 * duplicate-email rule would refuse the second, but the guest would then be told
 * they are already registered by their own successful attempt — a confusing
 * failure invented entirely by the retry.
 */
export function useSubmitRegistration(ticketTypeId: string) {
  return useMutation({
    mutationFn: (body: RegistrationSubmission) =>
      apiFetch<{ registered: boolean }>(
        `/ticket/register/${encodeURIComponent(ticketTypeId)}`,
        { method: "POST", body },
      ),
    retry: false,
  });
}

/** Order statuses that can never change again, so nothing needs to keep asking. */
const FINAL_ORDER_STATUSES: ReadonlySet<string> = new Set([
  "PAID",
  "CANCELLED",
  "EXPIRED",
]);

export function isFinalOrderStatus(status: string | undefined): boolean {
  return status !== undefined && FINAL_ORDER_STATUSES.has(status);
}

/**
 * The guest's own order page.
 *
 * There is NO fixed refetch interval any more (FR-021d). The endpoint itself
 * stays — it serves the initial render, the refetch a stream frame triggers, and
 * the degraded-mode reads `useCheckoutStatus` drives while the stream is known
 * to be failing. What is gone is the every-3-seconds read that ran underneath a
 * perfectly healthy stream and did nothing but cost requests.
 *
 * The fallback did not disappear with it: it moved to where it can be turned
 * off, which is the whole point. See `lib/checkout-status.ts`.
 */
export function useOrderDetail(orderNumber: string) {
  return useQuery({
    queryKey: queryKeys.order(orderNumber),
    queryFn: () =>
      apiFetch<TicketOrderDetail>(`/ticket/order/${encodeURIComponent(orderNumber)}`),
    enabled: orderNumber !== "",
    // Live payment status: never serve it from a cache.
    staleTime: 0,
    // Cheap, event-driven, and not repeating: a guest returning from their
    // banking app gets a fresh read on focus without anything polling meanwhile.
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    // An unknown order number stays unknown; retrying just repeats the 404.
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status === 404) && failureCount < 3,
  });
}

/**
 * Re-sends a guest their own ticket email from the confirmation screen.
 *
 * Distinct from the admin `useResendTicketEmail` below: that one is keyed by the
 * order's UUID behind a token, this one by the order number a guest actually
 * holds, and it never learns where the mail went.
 *
 * No retry: the endpoint is rate limited to one send per order per minute, so an
 * automatic second attempt would only ever earn a 429 and make the button look
 * broken. The 429 is surfaced to the caller as a cooldown instead.
 */
/**
 * Starts payment for a held order (POST /ticket/checkout/:order_id): the
 * Option B call that carries the buyer + visitor forms and returns the QR.
 */
export function useStartCheckout(orderNumber: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      apiFetch<CheckoutQRResponse>(
        `/ticket/checkout/${encodeURIComponent(orderNumber)}`,
        { method: "POST", body },
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.order(orderNumber) }),
    // A blind retry could race the idempotent-return branch; the screen
    // decides what to do with each failure code instead.
    retry: false,
  });
}

export function useGuestResendTicketEmail(orderNumber: string) {
  return useMutation({
    mutationFn: () =>
      apiFetch<PublicResendResponse>(`/ticket/resend-email`, {
        method: "POST",
        // Pass the object, not a string: apiFetch serializes what it is given.
        // Pre-stringifying sends a JSON *string* as the whole body, which the
        // server cannot bind — it answered "accepted" and sent nothing.
        body: { order_id: orderNumber },
      }),
    retry: false,
  });
}

export function useTicketByCode(code: string) {
  return useQuery({
    queryKey: queryKeys.ticket(code),
    queryFn: () => apiFetch<PublicTicket>(`/tickets/${encodeURIComponent(code)}`),
    enabled: code !== "",
    // A wrong code will stay wrong; retrying only burns the endpoint's rate limit.
    retry: false,
  });
}

// --- Admin: auth ----------------------------------------------------------

export function useAdminLogin() {
  return useMutation({
    mutationFn: (body: { email: string; password: string }) =>
      apiFetch<LoginResponse>("/admin/login", { method: "POST", body }),
  });
}

// --- Admin: events --------------------------------------------------------

export function useAdminEvents(params?: ListParams) {
  return useQuery({
    queryKey: queryKeys.adminEvents(params),
    queryFn: () =>
      adminFetch<Page<EventAdminView>>(`/admin/events${pageQuery(params)}`),
  });
}

/**
 * Every event as an id/name pair, for the filter dropdowns on Orders and
 * Attendees.
 *
 * Separate from useAdminEvents on purpose: that list is paginated, and a filter
 * built from one page of it would name only the first events while silently
 * hiding the rest.
 */
export function useAdminEventOptions() {
  return useQuery({
    queryKey: queryKeys.adminEventOptions,
    queryFn: () => adminFetch<EventOption[]>("/admin/events/options"),
  });
}

export function useAdminEvent(id: string) {
  return useQuery({
    queryKey: queryKeys.adminEvent(id),
    queryFn: () => adminFetch<EventAdminDetail>(`/admin/events/${id}`),
    enabled: id !== "",
  });
}

export function useCreateEvent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<EventAdminView>("/admin/events", { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "events"] }),
  });
}

export function useUpdateEvent(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<EventAdminView>(`/admin/events/${id}`, { method: "PUT", body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin", "events"] });
      void client.invalidateQueries({ queryKey: queryKeys.adminEvent(id) });
    },
  });
}

export function useDeleteEvent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => adminFetch<void>(`/admin/events/${id}`, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "events"] }),
  });
}

// --- Admin: CMS content (spec 008 US4) -------------------------------------

/** The admin's view of an event's T&C document; 404002 while unauthored. */
export function useAdminEventTerms(eventId: string) {
  return useQuery({
    queryKey: [...queryKeys.adminEvent(eventId), "terms"] as const,
    queryFn: () => adminFetch<EventTerms>(`/admin/events/${eventId}/terms`),
    enabled: eventId !== "",
    // "Not authored yet" is a state, not a transient failure.
    retry: false,
  });
}

export function useUpsertEventTerms(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (content: string) =>
      adminFetch<EventTerms>(`/admin/events/${eventId}/terms`, {
        method: "PUT",
        body: { content },
      }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: [...queryKeys.adminEvent(eventId), "terms"] }),
  });
}

/**
 * The admin child-collection route shape: `/admin/events/{id}/{kind}`.
 *
 * "social-media" (spec 024) joins the three content-block kinds because it is
 * the same shape end to end — same nesting, same 201-on-create, same 200-with-
 * null-data on update and delete — so the four hooks below serve it verbatim
 * rather than gaining a near-duplicate set.
 */
export type ContentBlockKind = "activities" | "guest-stars" | "guidelines" | "social-media";

function contentKey(eventId: string, kind: ContentBlockKind) {
  return [...queryKeys.adminEvent(eventId), "content", kind] as const;
}

export function useAdminContentBlocks<T>(eventId: string, kind: ContentBlockKind) {
  return useQuery({
    queryKey: contentKey(eventId, kind),
    queryFn: () => adminFetch<T[]>(`/admin/events/${eventId}/${kind}`),
    enabled: eventId !== "",
  });
}

export function useCreateContentBlock(eventId: string, kind: ContentBlockKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<unknown>(`/admin/events/${eventId}/${kind}`, { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: contentKey(eventId, kind) }),
  });
}

export function useUpdateContentBlock(eventId: string, kind: ContentBlockKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) =>
      adminFetch<void>(`/admin/events/${eventId}/${kind}/${id}`, { method: "PUT", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: contentKey(eventId, kind) }),
  });
}

export function useDeleteContentBlock(eventId: string, kind: ContentBlockKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<void>(`/admin/events/${eventId}/${kind}/${id}`, { method: "DELETE" }),
    onSuccess: () => client.invalidateQueries({ queryKey: contentKey(eventId, kind) }),
  });
}

/**
 * The shared social platform master (spec 024).
 *
 * `staleTime: Infinity` matches `useGenders`, and for the same reason: this list
 * has no application write path at all — only a migration changes it — so
 * refetching it during a session can never return anything different. It is the
 * one deliberate exception to the app-wide `staleTime: 0`, which exists because
 * quotas are live inventory. Platforms are not.
 */
export function useSocialPlatforms() {
  return useQuery({
    queryKey: queryKeys.socialPlatforms,
    queryFn: () => adminFetch<SocialPlatform[]>("/admin/social-media"),
    // NOT Infinity any more. The list gained a write path (spec 024's master
    // CRUD), so a session CAN change it — and an admin who has just renamed a
    // platform must see the new name in the authoring dropdown without a reload.
    // The gender list keeps Infinity precisely because it still has no writer.
    staleTime: 0,
  });
}

export function useCreateSocialPlatform() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; icon: string }) =>
      adminFetch<SocialPlatform>("/admin/social-media", { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.socialPlatforms }),
  });
}

export function useUpdateSocialPlatform() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: number; body: { name: string; icon: string } }) =>
      adminFetch<void>(`/admin/social-media/${id}`, { method: "PUT", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.socialPlatforms }),
  });
}

/**
 * Retire or restore a platform. There is no delete: a row that saved links point
 * at must keep resolving, and the database refuses a delete that would orphan
 * one.
 */
export function useSetSocialPlatformActive() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      adminFetch<void>(`/admin/social-media/${id}/active`, {
        method: "PUT",
        body: { is_active: isActive },
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.socialPlatforms }),
  });
}

// --- Admin: ticket types (flat routes per the locked PRD §1.5) ------------

export function useAdminTicketTypes(eventId: string) {
  return useQuery({
    queryKey: queryKeys.adminTicketTypes(eventId),
    queryFn: () =>
      adminFetch<TicketTypeAdminView[]>(`/admin/ticket-types?event_id=${eventId}`),
    enabled: eventId !== "",
  });
}

export function useCreateTicketType(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<TicketTypeAdminView>("/admin/ticket-types", { method: "POST", body }),
    onSuccess: () => invalidateTicketTypes(client, eventId),
  });
}

export function useUpdateTicketType(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) =>
      adminFetch<TicketTypeAdminView>(`/admin/ticket-types/${id}`, { method: "PUT", body }),
    onSuccess: () => invalidateTicketTypes(client, eventId),
  });
}

export function useDeleteTicketType(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<void>(`/admin/ticket-types/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidateTicketTypes(client, eventId),
  });
}

// --- Admin: packages ------------------------------------------------------

export function useAdminPackages(eventId: string) {
  return useQuery({
    queryKey: queryKeys.adminPackages(eventId),
    // Availability is derived per request from live constituent quota, so this
    // must not be served from a stale cache.
    queryFn: () =>
      adminFetch<PackageAdminView[]>(
        `/admin/packages?event_id=${encodeURIComponent(eventId)}`,
      ),
    enabled: eventId !== "",
  });
}

export function useCreatePackage(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<PackageAdminView>("/admin/packages", { method: "POST", body }),
    onSuccess: () => invalidatePackages(client, eventId),
  });
}

export function useUpdatePackage(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: unknown }) =>
      adminFetch<PackageAdminView>(`/admin/packages/${id}`, { method: "PUT", body }),
    onSuccess: () => invalidatePackages(client, eventId),
  });
}

export function useDeletePackage(eventId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<void>(`/admin/packages/${id}`, { method: "DELETE" }),
    onSuccess: () => invalidatePackages(client, eventId),
  });
}

function invalidatePackages(client: ReturnType<typeof useQueryClient>, eventId: string) {
  void client.invalidateQueries({ queryKey: queryKeys.adminPackages(eventId) });
  void client.invalidateQueries({ queryKey: queryKeys.adminEvent(eventId) });
}

function invalidateTicketTypes(
  client: ReturnType<typeof useQueryClient>,
  eventId: string,
) {
  void client.invalidateQueries({ queryKey: queryKeys.adminTicketTypes(eventId) });
  void client.invalidateQueries({ queryKey: queryKeys.adminEvent(eventId) });
}

// --- Admin: read-only views ----------------------------------------------

export function useAdminOrders(
  status?: string,
  eventId?: string,
  search?: string,
  paging?: ListParams,
) {
  return useQuery({
    queryKey: queryKeys.adminOrders(status, eventId, search, paging),
    queryFn: () => {
      const params = new URLSearchParams();
      if (status) params.set("status", status);
      if (eventId) params.set("event_id", eventId);
      if (search) params.set("search", search);
      appendPaging(params, paging);
      const query = params.toString();
      return adminFetch<Page<OrderSummary>>(`/admin/orders${query ? `?${query}` : ""}`);
    },
  });
}

export function useAdminAttendees(
  orderId?: string,
  eventId?: string,
  search?: string,
  paging?: ListParams,
) {
  return useQuery({
    queryKey: queryKeys.adminAttendees(orderId, eventId, search, paging),
    queryFn: () => {
      const params = new URLSearchParams();
      if (orderId) params.set("order_id", orderId);
      if (eventId) params.set("event_id", eventId);
      if (search) params.set("search", search);
      appendPaging(params, paging);
      const query = params.toString();
      return adminFetch<Page<AttendeeSummary>>(`/admin/attendees${query ? `?${query}` : ""}`);
    },
  });
}

// --- Admin: door operations ----------------------------------------------

export function useValidateTicket() {
  return useMutation({
    mutationFn: (code: string) =>
      adminFetch<ValidationResult>("/admin/tickets/validate", {
        method: "POST",
        body: { code },
      }),
  });
}

export function useMarkTicketUsed() {
  return useMutation({
    mutationFn: (code: string) =>
      adminFetch<MarkUsedResponse>(
        `/admin/tickets/${encodeURIComponent(code.trim().toUpperCase())}/use`,
        { method: "POST" },
      ),
  });
}

export function useResendTicketEmail() {
  return useMutation({
    mutationFn: (orderId: string) =>
      adminFetch<ResendResponse>(`/admin/orders/${orderId}/resend-email`, {
        method: "POST",
      }),
  });
}

/**
 * Downloads one of an order's documents (spec 026).
 *
 * A mutation rather than a query, and that is not a technicality: a query is a
 * cacheable read of state the UI displays, whereas this is an action the operator
 * takes, whose result is a file leaving the browser. Making it a query would mean
 * TanStack could refetch it on a window focus and silently save a second copy.
 *
 * The variable is the order id, so `isPending` is scoped to the request in flight
 * and the caller can key its own per-row state off `variables` (FR-017). While one
 * download is running, a second press of the SAME control is dropped rather than
 * queued — the operator gets one file per press, not one per impatient click.
 *
 * The token rides the Authorization header the whole way and the object URL is
 * revoked as soon as the file is handed over, so no link to the document survives
 * the download (FR-016). A 401 anywhere in here runs `adminFetchBlob`'s shared
 * expiry path — the same one every other admin action uses — which clears the
 * stored token so the next navigation lands on sign-in rather than on an
 * unexplained failure (FR-014).
 */
function useDownloadDocument(document: "tickets" | "receipt") {
  return useMutation({
    mutationFn: async ({ orderId, orderNumber }: DownloadDocumentVars) => {
      const file = await adminFetchBlob(
        `/admin/orders/${encodeURIComponent(orderId)}/${document}`,
      );
      // The server names the file; the fallback only covers a proxy that strips
      // Content-Disposition, and still identifies the order.
      saveBlob(file.blob, downloadFilename(file.filename, `${document}-${orderNumber}.pdf`));
    },
  });
}

/** What a download needs: the id to fetch by, the number to fall back to. */
export type DownloadDocumentVars = {
  orderId: string;
  orderNumber: string;
};

/** Downloads an order's e-ticket document — every ticket in the order (US1). */
export function useDownloadTickets() {
  return useDownloadDocument("tickets");
}

/**
 * Downloads an order's payment receipt (US2).
 *
 * Refused with 400007 for a free registration, which has no receipt because it
 * had no payment. The caller does not show this control for such an order, so the
 * code is a backstop rather than the normal path.
 */
export function useDownloadReceipt() {
  return useDownloadDocument("receipt");
}

// --- Admin: fee master (clarified 2026-08-05) ------------------------------

export function useAdminFees(params?: ListParams) {
  return useQuery({
    queryKey: queryKeys.adminFees(params),
    queryFn: () => adminFetch<Page<FeeAdminView>>(`/admin/fees${pageQuery(params)}`),
  });
}

export function useCreateFee() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<FeeAdminView>("/admin/fees", { method: "POST", body }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "fees"] }),
  });
}

export function useUpdateFee(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: unknown) =>
      adminFetch<FeeAdminView>(`/admin/fees/${encodeURIComponent(id)}`, {
        method: "PUT",
        body,
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "fees"] }),
  });
}

export function useDeleteFee() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      adminFetch<{ message: string }>(`/admin/fees/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["admin", "fees"] }),
  });
}

// --- Admin: one order's payment story (spec 012 US6) -----------------------
//
// Both of these are reads, and that is the design rather than an omission. When
// a guest's notification is lost the order expires and its seats go back on
// sale; the recovery is for ops to top the quota up and ask the gateway to
// resend that transaction's notification, which settles the order through the
// ordinary path. Nothing in this app records that a payment happened — the
// gateway stays the single source of payment truth.

/**
 * Every notification recorded against one order — accepted and refused, newest
 * first — so it can be matched against the gateway's own dashboard before a
 * resend is requested.
 */
export function useOrderNotifications(orderId: string) {
  return useQuery({
    queryKey: queryKeys.adminOrderNotifications(orderId),
    queryFn: () =>
      adminFetch<PaymentNotification[]>(
        `/admin/payment/order/${encodeURIComponent(orderId)}/notifications`,
      ),
    enabled: orderId !== "",
    // Live operational state: never served from a cache.
    staleTime: 0,
  });
}

/**
 * What the order holds per ticket type against what remains.
 *
 * This is the figure that sizes a quota top-up, and it is not available
 * anywhere else: the sold count on the ticket-type editor counts released
 * orders too, so it overstates what has actually been sold and would lead an
 * operator to add too few seats.
 */
export function useOrderHolds(orderId: string) {
  return useQuery({
    queryKey: queryKeys.adminOrderHolds(orderId),
    queryFn: () =>
      adminFetch<PaymentOrderHold[]>(
        `/admin/payment/order/${encodeURIComponent(orderId)}/holds`,
      ),
    enabled: orderId !== "",
    staleTime: 0,
  });
}
