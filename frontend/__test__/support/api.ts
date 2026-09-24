/**
 * A thin client over the admin API, used to arrange the catalogue a scenario
 * needs and to read back state the UI does not surface.
 *
 * Arranging via the real API rather than SQL is deliberate: it means the setup
 * itself exercises the admin write paths, and — since those writes are what
 * invalidate the cache — a scenario that arranges through them is testing the
 * same invalidation the product depends on.
 */

import { PNG_64 } from "./images";
import { config } from "./env";

export type ApiResult<T> = { status: number; data: T };


/*
  ═══════════════════════════════════════════════════════════════════════════════
  THE SEEDED BANNER IS SERVED BY THE FRONTEND UNDER TEST, NOT BY THE INTERNET.

  `event-detail-view.tsx` renders `banner_url` as a plain `<img>`, and
  `GuestJourney.openEvent` navigates with `page.goto`, whose default
  `waitUntil: "load"` does not fire until every image has settled. A third-party
  image host therefore sat on the critical path of EVERY guest navigation in the
  13 spec files that seed an event through these helpers.

  Measured 2026-09-12, from the trace of a failed `event-social.spec.ts` run:
  the external banner took 7,213ms while every localhost resource took under
  27ms, and it was the only non-localhost request on the page. When it runs
  slower still the navigation hits the 30s `goto` timeout — and it fails in a way
  that reads like a broken page and is not one. The page had rendered completely,
  heading and countdown and all; only the `load` event was outstanding.

  Any locally served asset does. The column is stored verbatim — "a plain URL
  string" (`admin_dto.go`) — nothing validates it, and no spec asserts on the
  image itself.
  ═══════════════════════════════════════════════════════════════════════════════
*/
const SEEDED_BANNER_URL = `${config.frontendURL}/next.svg`;

/**
 * How a staff credential is presented to the API (spec 030).
 *
 * A COOKIE, not a bearer. The credential is the opaque secret sign-in hands
 * back; the API hashes it, resolves the session and renews it in one statement.
 * The `Authorization` slot belongs to the stateless JWT, which nothing in this
 * suite holds except the scenarios that mint one deliberately.
 *
 * `token` keeps its name across every helper here — there are well over a
 * hundred call sites and what they mean by it, "the thing that authenticates
 * this call", has not changed.
 */
export function staffCredentialHeader(token: string): Record<string, string> {
  return { cookie: `staff_session=${token}` };
}

export async function request<T>(
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<ApiResult<T>> {
  const { token, headers, ...rest } = init;

  const response = await fetch(`${config.apiURL}${path}`, {
    ...rest,
    headers: {
      "content-type": "application/json",
      ...(token ? staffCredentialHeader(token) : {}),
      ...headers,
    },
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  // The envelope is { data } on success and { code, message, data } on failure.
  return { status: response.status, data: (body.data ?? body) as T };
}

export async function adminLogin(): Promise<string> {
  // /auth/login, not a console route. Sign-in belongs to every role, and it is
  // the one staff route that cannot sit behind the authorization middleware —
  // a permission check there would need the session this call issues.
  // A USERNAME, not an email (spec 027 FR-016, 2026-09-08). Every role signs in
  // the same way now; an address presented here is refused (FR-018).
  // `session_token` since spec 030: one opaque credential, no JWT and no
  // refresh token. A build still reading `token` gets undefined here and every
  // subsequent call is refused, which is the intended way to notice.
  const { status, data } = await request<{ session_token: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username: config.admin.username, password: config.admin.password }),
  });
  if (status !== 200) {
    throw new Error(`admin login failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data.session_token;
}

export type SeededEvent = {
  id: string;
  slug: string;
  name: string;
};

export type SeededTicketType = {
  id: string;
  name: string;
  quota: number;
};

export function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function isoHoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

/**
 * The default admission window for a ticket type seeded against a
 * default-dated event (spec 015).
 *
 * Deliberately an hour INSIDE the event's +30d/+31d span rather than equal to
 * it. The event row and the ticket row are created by separate calls that read
 * the clock at different moments, so a nominally identical +31d would land a
 * few milliseconds AFTER the event's end and trip the containment check
 * (FR-005). Callers who need an exact match pass the event's own dates
 * explicitly, as createSellableEvent does.
 */
export function defaultEventWindow(): { start: string; end: string } {
  return { start: isoHoursFromNow(30 * 24 + 1), end: isoHoursFromNow(31 * 24 - 1) };
}

/**
 * The standard sales window's end, held inside an event that ends sooner.
 *
 * Spec 027 FR-247 (backend, 2026-09-12) refuses a ticket type still on sale
 * after its parent event has FINISHED. The flat +29d the seeding helpers used to
 * send outlives every event seeded to run now — `createRegistrationEvent({
 * admittingNow })` ends in EIGHT HOURS — so 123 scenarios died in their fixture
 * with a 400 naming `event_end_date`, none of them about sales windows at all.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * THE ARGUMENT IS THE EVENT'S OWN END DATE. NOT THE TICKET'S ADMISSION END.
 *
 * Capping on admission instead looks equivalent — admission already sits inside
 * the event (spec 015 FR-005), so it satisfies FR-247 too — and it silently
 * breaks the scenarios whose admission window is deliberately BEHIND them while
 * sales stay open (spec 015 FR-003, admin-console's expired-gate ticket). It
 * closes a window they need open, and where sales_start is the standard -1d it
 * inverts the window outright: `sales_end must not be before sales_start`.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Applied by the seeding helpers, which are the only callers that know the
 * event's dates. `createTicketType` keeps the flat default: called directly it
 * is handed an event on the standard +30d/+31d span, which outlives it anyway.
 */
function standardSalesEndWithin(eventEndDate: string): string {
  const standard = isoDaysFromNow(29);
  return Date.parse(standard) <= Date.parse(eventEndDate) ? standard : eventEndDate;
}

/**
 * Creates a published event with terms and one ticket type — the minimum a guest
 * needs to complete a purchase.
 *
 * Terms are not optional: booking refuses an event with no authored terms
 * (409001), because there would be nothing for the guest to have agreed to.
 */
export async function createSellableEvent(
  token: string,
  options: {
    slug: string;
    name?: string;
    quota?: number;
    price?: string;
    ticketName?: string;
    status?: "PUBLISHED" | "DRAFT";
    /**
     * The EVENT's own dates. Default to the standard +30d/+31d. Override both
     * together to seed an event that is running now — a validation scenario
     * needs one, because a ticket's admission window must sit inside its event
     * (spec 015 FR-005) and validation admits no tolerance (FR-014).
     */
    startDate?: string;
    endDate?: string;
    /** The ticket's admission window. Defaults to the event's own dates. */
    eventStart?: string;
    eventEnd?: string;
    /**
     * The stored `events.banner_url` text column. Omitted, it is the seeded
     * banner; `null` stores none at all, so a guest page falls back to its
     * placeholder (spec 032 FR-021).
     */
    bannerUrl?: string | null;
  },
): Promise<{ event: SeededEvent; ticketType: SeededTicketType }> {
  const startDate = options.startDate ?? isoDaysFromNow(30);
  const endDate = options.endDate ?? isoDaysFromNow(31);

  const event = await createEvent(token, {
    slug: options.slug,
    name: options.name ?? `UAT ${options.slug}`,
    status: options.status ?? "PUBLISHED",
    startDate,
    endDate,
    bannerUrl: options.bannerUrl,
  });

  await putTerms(token, event.id, "<p>These are the UAT terms and conditions.</p>");

  const ticketType = await createTicketType(token, {
    eventId: event.id,
    name: options.ticketName ?? "Regular",
    price: options.price ?? "150000.00",
    quota: options.quota ?? 10,
    // Sales may not outlive the event (FR-247), and `endDate` is frequently
    // hours away rather than the standard month.
    salesEnd: standardSalesEndWithin(endDate),
    eventStart: options.eventStart ?? startDate,
    eventEnd: options.eventEnd ?? endDate,
  });

  return { event, ticketType };
}

export async function createEvent(
  token: string,
  options: {
    slug: string;
    name: string;
    /**
     * The STORED status. COMPLETED is set directly rather than derived from a
     * past end date: nothing in the API derives it (FR-233), so an event whose
     * end has passed still reads PUBLISHED until an organiser says otherwise.
     */
    status?: "PUBLISHED" | "DRAFT" | "COMPLETED";
    startDate?: string;
    endDate?: string;
    /** Omitted: the seeded banner. `null`: no banner column at all. */
    bannerUrl?: string | null;
  },
): Promise<SeededEvent> {
  const { status, data } = await request<SeededEvent>("/super-admin/events", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: options.name,
      slug: options.slug,
      description: "Created by the UAT suite.",
      venue: "UAT Arena",
      address: "1 Test Street",
      start_date: options.startDate ?? isoDaysFromNow(30),
      end_date: options.endDate ?? isoDaysFromNow(31),
      banner_url:
        options.bannerUrl === undefined ? SEEDED_BANNER_URL : options.bannerUrl,
      status: options.status ?? "PUBLISHED",
    }),
  });

  if (status !== 201) {
    throw new Error(`create event failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

export async function updateEvent(
  token: string,
  eventId: string,
  patch: Record<string, unknown>,
): Promise<ApiResult<SeededEvent>> {
  // The endpoint is a full replace, so the caller sends a complete body.
  return request<SeededEvent>(`/super-admin/events/${eventId}`, {
    method: "PUT",
    token,
    body: JSON.stringify({
      description: "Created by the UAT suite.",
      venue: "UAT Arena",
      address: "1 Test Street",
      start_date: isoDaysFromNow(30),
      end_date: isoDaysFromNow(31),
      banner_url: SEEDED_BANNER_URL,
      ...patch,
    }),
  });
}

/**
 * Both deletes are guarded server-side and both return their refusal rather
 * than throwing, because the refusal is the interesting answer: an event whose
 * ticket types have been bought against is undeletable by design
 * (CodeEventHasOrders, admin_service.go), so a teardown running against a
 * deployment has to read the status and fall back to unpublishing.
 */
export async function deleteEvent(token: string, eventId: string): Promise<ApiResult<unknown>> {
  return request(`/super-admin/events/${eventId}`, { method: "DELETE", token });
}

/**
 * Every event the admin can see, in every status.
 *
 * Used to assert that something did NOT happen — that a refused or forged write
 * left the list exactly as it was. Arranging through the API rather than the
 * database is the rule (Constitution Principle VIII): those writes are also what
 * invalidate the cache, so going around them makes the setup lie.
 */
export async function adminEventList(
  token: string,
): Promise<Array<{ id: string; slug: string; name: string; status: string }>> {
  const { data } = await request<
    Array<{ id: string; slug: string; name: string; status: string }>
  >("/super-admin/events", { token });
  return data ?? [];
}

export async function deleteTicketType(
  token: string,
  ticketTypeId: string,
): Promise<ApiResult<unknown>> {
  return request(`/super-admin/ticket-types/${ticketTypeId}`, { method: "DELETE", token });
}

export async function putTerms(token: string, eventId: string, content: string): Promise<void> {
  const { status, data } = await request(`/super-admin/events/${eventId}/terms`, {
    method: "PUT",
    token,
    body: JSON.stringify({ content }),
  });
  if (status !== 200) {
    throw new Error(`put terms failed with ${status}: ${JSON.stringify(data)}`);
  }
}

export type SeededPackage = {
  id: string;
  name: string;
};

/**
 * Creates a bundle over the given ticket types, one of each per unit.
 *
 * A package holds no inventory of its own — what it can sell is derived from its
 * constituents' remaining quota — so there is deliberately no quota argument
 * here, and sending one would be rejected by the API.
 */
export async function createPackage(
  token: string,
  options: {
    eventId: string;
    name: string;
    price: string;
    ticketTypeIds: string[];
    salesStart?: string;
    salesEnd?: string;
  },
): Promise<SeededPackage> {
  const { status, data } = await request<SeededPackage>("/super-admin/packages", {
    method: "POST",
    token,
    body: JSON.stringify({
      event_id: options.eventId,
      name: options.name,
      description: "Bundle created by the UAT suite.",
      price: options.price,
      sales_start: options.salesStart ?? isoDaysFromNow(-1),
      sales_end: options.salesEnd ?? isoDaysFromNow(29),
      is_active: true,
      components: options.ticketTypeIds.map((id) => ({
        ticket_type_id: id,
        quantity_per_unit: 1,
      })),
    }),
  });

  if (status !== 201) {
    throw new Error(`create package failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

export async function createTicketType(
  token: string,
  options: {
    eventId: string;
    name: string;
    price: string;
    quota: number;
    /** Defaults to a window that is open now; override to close it. */
    salesStart?: string;
    salesEnd?: string;
    /**
     * The admission window (spec 015). Required by the API, and must sit inside
     * the parent event's own dates. Defaults to the standard +30d/+31d event
     * span, which is what createEvent seeds.
     */
    eventStart?: string;
    eventEnd?: string;
    /**
     * Spec 022. FALSE makes this a REGISTRATION-ONLY type: off every guest
     * purchase surface, unbundleable, and obtainable only at
     * /events/:slug/register/:id — free, whatever price is set.
     *
     * Defaults to `true`, matching the column. Left undefined the key is not
     * sent at all, which the server also reads as visible — but the default is
     * stated here rather than relied upon, because under this column's polarity
     * the unsafe direction is the falsy one.
     */
    isVisible?: boolean;
  },
): Promise<SeededTicketType> {
  const { status, data } = await request<SeededTicketType>("/super-admin/ticket-types", {
    method: "POST",
    token,
    body: JSON.stringify({
      event_id: options.eventId,
      name: options.name,
      price: options.price,
      quota: options.quota,
      sales_start: options.salesStart ?? isoDaysFromNow(-1),
      sales_end: options.salesEnd ?? isoDaysFromNow(29),
      event_start: options.eventStart ?? defaultEventWindow().start,
      event_end: options.eventEnd ?? defaultEventWindow().end,
      is_visible: options.isVisible ?? true,
    }),
  });

  if (status !== 201) {
    throw new Error(`create ticket type failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

/**
 * Replaces a ticket type, so a scenario can shut its sales window under a guest
 * who is mid-selection. The endpoint is a full replace, so every field is sent.
 */
export async function updateTicketTypeWindow(
  token: string,
  ticketTypeId: string,
  options: {
    eventId: string;
    name: string;
    price: string;
    quota: number;
    salesStart: string;
    salesEnd: string;
    /** Full replace: omitting these would blank the admission window. */
    eventStart?: string;
    eventEnd?: string;
  },
): Promise<void> {
  const { status, data } = await request(`/super-admin/ticket-types/${ticketTypeId}`, {
    method: "PUT",
    token,
    body: JSON.stringify({
      event_id: options.eventId,
      name: options.name,
      price: options.price,
      quota: options.quota,
      sales_start: options.salesStart,
      sales_end: options.salesEnd,
      event_start: options.eventStart ?? defaultEventWindow().start,
      event_end: options.eventEnd ?? defaultEventWindow().end,
    }),
  });
  if (status !== 200) {
    throw new Error(`update ticket type failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/**
 * Books against the public API as somebody else — the other buyer who takes the
 * seats while our guest is still choosing.
 *
 * Deliberately the real booking endpoint rather than an UPDATE on
 * `ticket_types.quota`: this is the call that holds the quota AND invalidates
 * the cached list, so a scenario arranged through it races the guest exactly
 * the way a second real guest would. Writing the quota directly would leave the
 * cache advertising seats that no longer exist and prove nothing.
 */
export async function bookAsAnotherGuest(
  eventId: string,
  ticketTypeId: string,
  quantity: number,
): Promise<{ order_id: string }> {
  const { status, data } = await request<{ order_id: string }>("/ticket/book", {
    method: "POST",
    body: JSON.stringify({
      event_id: eventId,
      items: [{ ticket_type_id: ticketTypeId, quantity }],
    }),
  });
  if (status !== 201) {
    throw new Error(`book failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

/**
 * The same second-guest booking, but for a bundle. `/ticket/book` takes either a
 * ticket_type_id or a package_id on a line, never both, so this cannot share the
 * function above without making its argument a union for one caller.
 */
export async function bookPackageAsAnotherGuest(
  eventId: string,
  packageId: string,
  quantity: number,
): Promise<{ order_id: string }> {
  const { status, data } = await request<{ order_id: string }>("/ticket/book", {
    method: "POST",
    body: JSON.stringify({
      event_id: eventId,
      items: [{ package_id: packageId, quantity }],
    }),
  });
  if (status !== 201) {
    throw new Error(`book package failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

// --- Reads used for assertions ---------------------------------------------

export async function publicEventList(): Promise<Array<{ slug: string; name: string }>> {
  const { data } = await request<Array<{ slug: string; name: string }>>("/event");
  return data;
}

export async function publicTicketTypes(
  slug: string,
): Promise<Array<{
  id: string;
  name: string;
  quota_remaining: number;
  event_start: string;
  event_end: string;
}>> {
  const { data } = await request<Array<{
  id: string;
  name: string;
  quota_remaining: number;
  event_start: string;
  event_end: string;
}>>(
    `/ticket/${encodeURIComponent(slug)}`,
  );
  return data;
}

/**
 * One page of an admin list, as every paginated admin endpoint returns it inside
 * the standard envelope's `data` (spec 021).
 */
export type PagedResponse<T> = {
  items: T[];
  page: number;
  limit: number;
  total: number;
  total_pages: number;
};

export type Paging = { page?: number; pageSize?: number };

/** Adds paging to a query string, omitting what was not asked for. */
function withPaging(params: URLSearchParams, paging: Paging = {}): URLSearchParams {
  if (paging.page !== undefined) params.set("page", String(paging.page));
  if (paging.pageSize !== undefined) params.set("limit", String(paging.pageSize));
  return params;
}

/**
 * Fetches one page of any admin list, returning the whole envelope payload so a
 * spec can assert on the total and the page count, not just the rows.
 */
export async function adminListPage<T>(
  token: string,
  path: string,
  params: URLSearchParams,
): Promise<PagedResponse<T>> {
  const query = params.toString();
  const { data } = await request<PagedResponse<T>>(`${path}${query ? `?${query}` : ""}`, {
    token,
  });
  return data;
}

export type AdminOrderRow = {
  /** The order's UUID — what the admin payment routes are keyed by. */
  id: string;
  order_number: string;
  status: string;
  buyer_name: string;
};

/**
 * One page of the admin order list. Returns the rows, which is what nearly every
 * caller wants; reach for `adminOrdersPage` when the total or the page count is
 * the thing under test.
 */
export async function adminOrders(
  token: string,
  filter: { status?: string; eventId?: string } & Paging = {},
): Promise<AdminOrderRow[]> {
  return (await adminOrdersPage(token, filter)).items;
}

/** One page of the admin order list, with its paging metadata intact. */
export async function adminOrdersPage(
  token: string,
  filter: { status?: string; eventId?: string } & Paging = {},
): Promise<PagedResponse<AdminOrderRow>> {
  const params = new URLSearchParams();
  if (filter.status) params.set("status", filter.status);
  if (filter.eventId) params.set("event_id", filter.eventId);
  withPaging(params, filter);

  return adminListPage<AdminOrderRow>(token, "/super-admin/orders", params);
}

export type AdminAttendeeRow = {
  name: string;
  email: string;
  ticket_type_name: string;
  order_number: string;
};

/** One page of the admin attendee list, with its paging metadata intact. */
export async function adminAttendeesPage(
  token: string,
  filter: { orderId?: string; eventId?: string } & Paging = {},
): Promise<PagedResponse<AdminAttendeeRow>> {
  const params = new URLSearchParams();
  if (filter.orderId) params.set("order_id", filter.orderId);
  if (filter.eventId) params.set("event_id", filter.eventId);
  withPaging(params, filter);

  return adminListPage<AdminAttendeeRow>(token, "/super-admin/attendees", params);
}

/** One page of the admin event list, with its paging metadata intact. */
export async function adminEventsPage(
  token: string,
  paging: Paging = {},
): Promise<PagedResponse<{ id: string; name: string; slug: string }>> {
  return adminListPage(
    token,
    "/super-admin/events",
    withPaging(new URLSearchParams(), paging),
  );
}

/**
 * Every event as an id/name pair — the selector read the filter dropdowns use.
 * Deliberately unpaginated, so a filter can always name every event.
 */
export async function adminEventOptions(
  token: string,
): Promise<Array<{ id: string; name: string }>> {
  const { data } = await request<Array<{ id: string; name: string }>>(
    "/super-admin/events/options",
    { token },
  );
  return data;
}

/**
 * The gateway's own reference for an order's payment session.
 *
 * Read through the ADMIN surface, because that is the only place it is exposed:
 * it is an internal support identifier and the guest payload deliberately omits
 * it. Reading it here is also the only way left to observe it from a test — the
 * checkout call is a server action now (frontend-architecture-refactor FR-014), so the browser never
 * sees the gateway's answer.
 *
 * The order list is paged (spec 021), so the largest page the server allows is
 * asked for: an order sitting on page two is not an order that does not exist.
 */
export async function paymentExternalReference(
  token: string,
  orderNumber: string,
): Promise<string | undefined> {
  const orders = await adminOrders(token, { page: 1, pageSize: 100 });
  const order = orders.find((row) => row.order_number === orderNumber);
  if (!order) return undefined;

  const { data } = await request<Array<{ ext_ref_id?: string }>>(
    `/super-admin/payment/order/${encodeURIComponent(order.id)}/notifications`,
    { token },
  );

  // Newest first; the session-open marker is the one that carries it.
  return data?.find((entry) => entry.ext_ref_id)?.ext_ref_id;
}

export type SeededFee = {
  id: string;
  name: string;
  fee_type: "PERCENT" | "FIXED";
  value: string;
  /** GLOBAL applies to every event; EVENT to one (spec 027 FR-228). */
  scope: "GLOBAL" | "EVENT";
  /** Null for a global fee. */
  event_id: string | null;
  /** Whether this caller may change the row — false for a global row on an event's tab. */
  editable: boolean;
};

/**
 * Add one fee to the master list, so an order books with `total_amount`
 * genuinely above its `subtotal`.
 *
 * Call this per-test rather than relying on the seed: migration 000010 inserts
 * `PPN (11%)` and `Admin Fee`, but `resetDatabase` TRUNCATEs `fees` along with
 * everything else (support/db.ts), so by the time a scenario runs there are no
 * fees at all and every order has `total_amount === subtotal`. A fee assertion
 * written against that state passes whatever the code does.
 */
export async function createFee(
  token: string,
  fee: {
    name: string;
    feeType: "PERCENT" | "FIXED";
    value: string;
    position?: number;
    /**
     * SCOPE (spec 027 FR-228). Omitted creates a GLOBAL fee — applied to every
     * booking on every event. Given, it creates a fee on that event alone.
     *
     * THE DEFAULT IS DELIBERATE AND IS ALSO A TRAP. `resetDatabase` truncates
     * `fees`, so a run starts with none of either kind; a global fee seeded
     * here therefore reaches every event the test creates afterwards, which is
     * exactly what makes the "a global fee reaches a later event" assertion
     * possible. It also means a test that MEANT "this event charges X" and
     * omitted `eventId` will pass while charging every other event in the
     * fixture too.
     */
    eventId?: string;
  },
): Promise<SeededFee> {
  const { status, data } = await request<SeededFee>("/super-admin/fees", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: fee.name,
      fee_type: fee.feeType,
      value: fee.value,
      position: fee.position ?? 1,
      is_active: true,
      ...(fee.eventId ? { event_id: fee.eventId } : {}),
    }),
  });
  if (status !== 201) {
    throw new Error(`create fee failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

/**
 * Attempts a fee create and returns the refusal instead of throwing.
 *
 * The scope rules are enforced by REFUSALS — a second global of one name, an
 * event fee taking an active global's name — and a helper that throws on
 * anything but 201 cannot assert them.
 */
export async function createFeeExpectingRefusal(
  token: string,
  fee: {
    name: string;
    feeType: "PERCENT" | "FIXED";
    value: string;
    position?: number;
    eventId?: string;
  },
): Promise<{ status: number; data: unknown }> {
  return request("/super-admin/fees", {
    method: "POST",
    token,
    body: JSON.stringify({
      name: fee.name,
      fee_type: fee.feeType,
      value: fee.value,
      position: fee.position ?? 1,
      is_active: true,
      ...(fee.eventId ? { event_id: fee.eventId } : {}),
    }),
  });
}

export type PublicOrderSlot = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  /** Date-only, YYYY-MM-DD. */
  dob: string | null;
  /** What a restored form submits; the name beside it is what it displays. */
  gender_id: number | null;
  gender: string | null;
};

/**
 * Every fee on the master list, for asserting that a write did or did not land.
 *
 * The list is paged (spec 021), so the largest page the server allows is asked
 * for rather than the default: a caller checking that a write landed must not be
 * told "no" because the row it wants sits on page two.
 */
export async function adminFeeList(token: string): Promise<SeededFee[]> {
  const page = await adminListPage<SeededFee>(
    token,
    "/super-admin/fees",
    withPaging(new URLSearchParams(), { page: 1, pageSize: 100 }),
  );
  return page?.items ?? [];
}

/**
 * The fees an EVENT is priced by: the union of the active global rows and that
 * event's own (spec 027 FR-228).
 *
 * Distinct from `adminFeeList`, which since FR-228 answers GLOBAL rows only —
 * `/super-admin/fees` without an event is the platform list. Asserting an
 * event's pricing against that one would miss every fee the event adds.
 */
export async function eventFeeList(
  token: string,
  eventId: string,
): Promise<SeededFee[]> {
  const params = new URLSearchParams({ event_id: eventId });
  const page = await adminListPage<SeededFee>(
    token,
    "/super-admin/fees",
    withPaging(params, { page: 1, pageSize: 100 }),
  );
  return page?.items ?? [];
}

export type PublicOrder = {
  order_id: string;
  status: string;
  total_amount: string;
  subtotal: string | null;
  fees: Array<{ name: string; amount: string }>;
  payment: {
    amount: string;
    /**
     * Where the API renders this order's code. The browser never loads it from
     * there — the application proxies it (spec 018 FR-001) — but the API
     * reporting a path is still what says a code was issued at all.
     */
    qr_image_path?: string;
  } | null;
  /** False until a payment code has actually been stamped (spec 011 FR-030). */
  payment_started: boolean;
  /** Holder details as stored; null in every field until checkout saves them. */
  slots: PublicOrderSlot[];
};

/**
 * The guest order read the order screens route on. Used here to assert against
 * the authoritative figures rather than against what the panel happens to
 * render — the point of spec 011 FR-016b is that the stored total does NOT move,
 * and only the API can say so.
 */
export async function publicOrder(orderNumber: string): Promise<PublicOrder> {
  const { status, data } = await request<PublicOrder>(
    `/ticket/order/${encodeURIComponent(orderNumber)}`,
  );
  if (status !== 200) {
    throw new Error(`read order ${orderNumber} failed with ${status}`);
  }
  return data;
}

/**
 * The gender master list (spec 023). Served from the read cache once warm, and
 * identical either way — which is the whole point of the scenarios that use it.
 */
/**
 * The identifier of a gender by name. Forms submit the identifier (spec 011
 * FR-034), and the seeded ids are not a contract — migration 0013 fixes the
 * ORDER STATUS ids only — so a spec asserting a literal would be encoding an
 * accident.
 */
export async function genderIdFor(name: string): Promise<number> {
  const match = (await publicGenders()).find((g) => g.name === name);
  if (match === undefined) throw new Error(`no gender named ${name} in the master list`);
  return match.id;
}

export async function publicGenders(): Promise<Array<{ id: number; name: string }>> {
  const { status, data } = await request<Array<{ id: number; name: string }>>("/ticket/genders");
  if (status !== 200) {
    throw new Error(`read genders failed with ${status}`);
  }
  return data;
}

export async function flushCache(token: string): Promise<ApiResult<{ status: string }>> {
  return request<{ status: string }>("/super-admin/cache/refresh", { method: "POST", token });
}

export async function health(): Promise<{ status: string; cache?: string }> {
  const response = await fetch(`${config.apiRootURL}/healthz`);
  // Asserted rather than validated, matching `request` above: `.json()` is typed
  // `unknown` under Node's fetch, and this suite treats the API's own contract as
  // the source of truth. The assertion was implicit until the suite gained a
  // tsconfig (frontend-architecture-refactor T019) and the compiler asked for it.
  return (await response.json()) as { status: string; cache?: string };
}

/** Prometheus text exposition, for asserting cache hit/miss behaviour. */
export async function metrics(): Promise<string> {
  const response = await fetch(`${config.apiRootURL}/metrics`);
  return response.text();
}

export function metricValue(body: string, needle: string): number {
  const line = body.split("\n").find((l) => l.startsWith(needle));
  if (!line) return 0;
  return Number(line.slice(line.lastIndexOf(" ") + 1));
}

/**
 * The guest-facing resend (spec 008 FR-024): the buyer asks for their own
 * tickets again, identified only by the order number.
 *
 * It answers 202 with the same bytes whatever it finds, so the status here says
 * nothing about whether mail went out — that is the point of the endpoint, and
 * why the delivery assertion reads Mailpit rather than this response.
 */
export async function resendTicketEmail(orderNumber: string): Promise<ApiResult<unknown>> {
  return request<unknown>("/ticket/resend-email", {
    method: "POST",
    body: JSON.stringify({ order_id: orderNumber }),
  });
}

/**
 * A Terms & Conditions document long enough that it must actually be SCROLLED.
 *
 * The default fixture is `<p>These are the UAT terms and conditions.</p>`, which
 * fits inside the dialog's reading area — and since FR-014d was REVERSED on
 * 2026-08-26 such a document never ticks the agreement box at all. There is no
 * end to reach, so there is no automatic tick to observe.
 *
 * Any scenario whose subject is the SCROLL route must therefore seed this
 * instead. Against the short fixture that route does not merely prove nothing,
 * it cannot run: scrolling reaches no end, the Agree button never appears, and
 * the scenario times out. (Before the reversal the failure was quieter and
 * worse — a short document satisfied the gate by being shown, so the suite would
 * pass identically against a build with the gate deleted. That was the "green
 * because nobody looked" case Principle VIII exists to prevent.)
 *
 * 60 numbered clauses is comfortably past the dialog's max height at every
 * viewport the suite runs, without being so large it slows the render.
 */
export function longTermsHtml(clauses = 60): string {
  const items = Array.from(
    { length: clauses },
    (_, i) =>
      `<li>Clause ${i + 1}. This clause exists to make the document taller than the ` +
      `reading area, so the read-through gate has something to gate on.</li>`,
  ).join("");
  return `<ol>${items}<li id="last-clause">Final clause. You have reached the end.</li></ol>`;
}

/** Seeds an event whose terms are long enough to exercise the read-through gate. */
export async function putLongTerms(token: string, eventId: string): Promise<void> {
  await putTerms(token, eventId, longTermsHtml());
}

/**
 * A published event carrying BOTH a purchasable ticket type and a
 * registration-only one (spec 022), plus long terms.
 *
 * Both types on one event on purpose: it is the arrangement that catches
 * containment failing in either direction — the invitation type leaking onto the
 * guest list, or the filter being so eager it hides the purchasable one too.
 */
/**
 * The terms version token, fetched the way the form fetches it.
 *
 * NEVER invent this with `new Date()`. Registration and booking compare what
 * the caller sends against the event's stored terms timestamp and refuse a
 * stale one with 409002 — and the database's clock can sit marginally ahead of
 * this process's, so a freshly minted "now" reads as older than terms written a
 * moment earlier. That failure is a coin flip: it passes running one spec and
 * fails under a full suite, which is exactly how it was found.
 */
export async function currentTermsUpdatedAt(slug: string): Promise<string> {
  const { data } = await request<{ updated_at: string }>(
    `/ticket/terms-condition/${encodeURIComponent(slug)}`,
  );
  return data.updated_at;
}

export async function createRegistrationEvent(
  token: string,
  options: {
    slug: string;
    name?: string;
    quota?: number;
    registrationQuota?: number;
    /**
     * Seed an event that is running NOW, so an issued ticket is inside its
     * admission window and validates as `Valid` rather than `NOT_YET_VALID`.
     *
     * Off by default: the standard +30d/+31d window is what every other scenario
     * wants, and a door-validation scenario is the exception. A ticket's
     * admission window must sit inside its event's own dates (spec 015 FR-005),
     * so both move together — which is why this is one flag and not two dates.
     */
    admittingNow?: boolean;
  },
): Promise<{
  event: SeededEvent;
  purchasable: SeededTicketType;
  registration: SeededTicketType;
}> {
  // Computed ONCE and reused, with the ticket window strictly INSIDE the event's.
  // Calling isoHoursFromNow twice would read the clock twice, and an admission
  // window equal to its parent's can land microseconds outside it — containment
  // then fails with a 400 that reads like a bug in the fixture rather than a
  // race (spec 015 FR-005).
  const eventStart = isoHoursFromNow(-2);
  const eventEnd = isoHoursFromNow(8);
  const admitStart = isoHoursFromNow(-1);
  const admitEnd = isoHoursFromNow(6);

  const { event, ticketType } = await createSellableEvent(token, {
    slug: options.slug,
    name: options.name,
    quota: options.quota ?? 10,
    ...(options.admittingNow
      ? { startDate: eventStart, endDate: eventEnd, eventStart: admitStart, eventEnd: admitEnd }
      : {}),
  });
  await putLongTerms(token, event.id);

  const registration = await createTicketType(token, {
    eventId: event.id,
    name: "Invitation Access",
    // Priced at zero by convention only — FR-003 makes the column independent of
    // price, and a registration charges nothing whatever is stored.
    price: "0.00",
    quota: options.registrationQuota ?? 5,
    isVisible: false,
    // FR-247 again, against the SAME event `createSellableEvent` just seeded
    // above: eight hours from now under `admittingNow`, the standard +31d
    // otherwise.
    salesEnd: standardSalesEndWithin(options.admittingNow ? eventEnd : isoDaysFromNow(31)),
    ...(options.admittingNow ? { eventStart: admitStart, eventEnd: admitEnd } : {}),
  });

  return { event, purchasable: ticketType, registration };
}

/**
 * The API's response with the ENVELOPE INTACT — `{ code, message, data }` — not
 * unwrapped the way `request` returns it.
 *
 * `request` returns `body.data ?? body`, which is right for reading a success
 * payload and wrong for comparing two refusals: every 404 carries `data: null`,
 * so two refusals compared through `request` are equal whatever their code and
 * message say. A scenario asserting that refusals are INDISTINGUISHABLE
 * (spec 022 FR-012) would then pass against a server that distinguished them
 * perfectly — the exact false green the assertion exists to prevent.
 */
export async function requestRaw(
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<{ status: number; body: unknown }> {
  const { token, headers, ...rest } = init;

  const response = await fetch(`${config.apiURL}${path}`, {
    ...rest,
    headers: {
      "content-type": "application/json",
      ...(token ? staffCredentialHeader(token) : {}),
      ...headers,
    },
  });

  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
}

// --- Spec 024: event social media --------------------------------------------

export type SeededSocialLink = {
  id: string;
  platform_id: number;
  platform_name: string;
  icon: string;
  url: string;
};

export type SocialPlatform = { id: number; name: string; icon: string };

/**
 * The seeded WhatsApp platform id (migration 000018).
 *
 * The header's Help override resolves WhatsApp BY ID, never by display name, so
 * the id is a schema contract and a spec may name it. Asserting through a
 * name lookup instead would pass even if the product had started matching on a
 * renameable string, which is the bug the id-based resolution exists to prevent.
 */
export const WHATSAPP_PLATFORM_ID = 1;
export const INSTAGRAM_PLATFORM_ID = 2;
export const YOUTUBE_PLATFORM_ID = 4;

/** The shared platform master, as the admin authoring dropdown reads it. */
export async function listSocialPlatforms(token: string): Promise<SocialPlatform[]> {
  const { status, data } = await request<SocialPlatform[]>("/super-admin/social-media", { token });
  if (status !== 200) {
    throw new Error(`list social platforms failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

export async function createEventSocialLink(
  token: string,
  eventId: string,
  options: { platformId: number; url: string },
): Promise<SeededSocialLink> {
  const { status, data } = await request<SeededSocialLink>(
    `/super-admin/events/${eventId}/social-media`,
    {
      method: "POST",
      token,
      body: JSON.stringify({ platform_id: options.platformId, url: options.url }),
    },
  );
  if (status !== 201) {
    throw new Error(`create social link failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

/**
 * Raw variant for refusal scenarios: returns the envelope instead of throwing,
 * so a spec can assert the status and sub-code a conflict renders.
 */
export function createEventSocialLinkRaw(
  token: string,
  eventId: string,
  options: { platformId: number; url: string },
): Promise<ApiResult<unknown>> {
  return request(`/super-admin/events/${eventId}/social-media`, {
    method: "POST",
    token,
    body: JSON.stringify({ platform_id: options.platformId, url: options.url }),
  });
}

export async function listEventSocialLinks(
  token: string,
  eventId: string,
): Promise<SeededSocialLink[]> {
  const { status, data } = await request<SeededSocialLink[]>(
    `/super-admin/events/${eventId}/social-media`,
    { token },
  );
  if (status !== 200) {
    throw new Error(`list social links failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

export async function deleteEventSocialLink(
  token: string,
  eventId: string,
  linkId: string,
): Promise<void> {
  const { status, data } = await request(`/super-admin/events/${eventId}/social-media/${linkId}`, {
    method: "DELETE",
    token,
  });
  // 200 with a null data field, not 204 — content.go's convention (spec 024).
  if (status !== 200) {
    throw new Error(`delete social link failed with ${status}: ${JSON.stringify(data)}`);
  }
}

// --- Spec 024: the platform master's write path -------------------------------

export async function createSocialPlatform(
  token: string,
  options: { name: string; icon: string },
): Promise<SocialPlatform> {
  const { status, data } = await request<SocialPlatform>("/super-admin/social-media", {
    method: "POST",
    token,
    body: JSON.stringify(options),
  });
  if (status !== 201) {
    throw new Error(`create social platform failed with ${status}: ${JSON.stringify(data)}`);
  }
  return data;
}

/** Raw variant for refusal scenarios: returns the envelope instead of throwing. */
export function createSocialPlatformRaw(
  token: string,
  options: { name: string; icon: string },
): Promise<ApiResult<unknown>> {
  return request("/super-admin/social-media", {
    method: "POST",
    token,
    body: JSON.stringify(options),
  });
}

export async function updateSocialPlatform(
  token: string,
  id: number,
  options: { name: string; icon: string },
): Promise<void> {
  const { status, data } = await request(`/super-admin/social-media/${id}`, {
    method: "PUT",
    token,
    body: JSON.stringify(options),
  });
  if (status !== 200) {
    throw new Error(`update social platform failed with ${status}: ${JSON.stringify(data)}`);
  }
}

export async function setSocialPlatformActive(
  token: string,
  id: number,
  isActive: boolean,
): Promise<void> {
  const { status, data } = await request(`/super-admin/social-media/${id}/active`, {
    method: "PUT",
    token,
    body: JSON.stringify({ is_active: isActive }),
  });
  if (status !== 200) {
    throw new Error(`set social platform active failed with ${status}: ${JSON.stringify(data)}`);
  }
}

/**
 * The object an image link names, without its signature (spec 032).
 *
 * Every image the store serves is a SIGNED link, and a signature embeds the moment
 * it was made — so two reads of the same logo can carry two different URLs. With the
 * read cache on, the API hands out one link for days and the two agree; with it off
 * (`E2E_CACHE_ENABLED=false`, the maintainer's second full run), every read signs
 * afresh and they do not. A scenario that compares whole URLs therefore passes in one
 * cache mode and fails in the other. Compare the OBJECT instead: origin plus path.
 */
export function objectAddress(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname}`;
}

/** Matches a signed link to the same object as `url`, whatever its signature. */
export function signedLinkTo(url: string): RegExp {
  const escaped = objectAddress(url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped}\\?.*X-Amz-Signature=`);
}

/**
 * Puts a logo on an event and returns the public address it is served from
 * (spec 031).
 *
 * ARRANGEMENT through the real API, which Principle VIII permits the suite's own
 * process to do — and which is the only sane option here. Driving the admin
 * dropzone would put a staff sign-in and a tab navigation inside every guest
 * scenario that merely needs the event to HAVE a logo. `admin-event.spec.ts`
 * still drives that UI, which is where the upload control itself is covered.
 *
 * The three steps are the real ones, in the real order: mint a credential, POST
 * the bytes straight to the object store, then claim the upload. Two properties
 * of the POST are load-bearing, both copied from `lib/event/upload-brand-asset.ts`:
 * every policy field is appended BEFORE `file` (S3 ignores anything after it, so
 * the reversed order uploads an object with none of its constraints), and no
 * Content-Type header is set by hand (fetch derives the multipart boundary, and
 * setting the header without one makes the store refuse the request).
 */
export async function attachBrandAsset(
  kind: "logo" | "banner",
  eventID: string,
  token: string,
  bytes: Buffer = Buffer.from(PNG_64, "base64"),
  contentType = "image/png",
): Promise<string> {
  const { data: credential } = await request<{
    upload_id: string;
    url: string;
    fields: Record<string, string>;
  }>(`/super-admin/events/${eventID}/brand/${kind}/upload`, {
    method: "POST",
    token,
    body: JSON.stringify({ content_type: contentType }),
  });

  const form = new FormData();
  for (const [field, value] of Object.entries(credential.fields)) {
    form.append(field, value);
  }
  form.append("file", new Blob([new Uint8Array(bytes)], { type: contentType }));

  const upload = await fetch(credential.url, { method: "POST", body: form });
  if (!upload.ok) {
    throw new Error(
      `the object store refused the ${kind}: ${upload.status} ${await upload.text()}`,
    );
  }

  const { data: saved } = await request<{ url: string }>(
    `/super-admin/events/${eventID}/brand/${kind}`,
    {
      method: "PUT",
      token,
      body: JSON.stringify({ upload_id: credential.upload_id, size_bytes: bytes.length }),
    },
  );
  return saved.url;
}

/** Uploads and attaches an event's logo; returns the signed link it is served at. */
export async function attachEventLogo(
  eventID: string,
  token: string,
  bytes: Buffer = Buffer.from(PNG_64, "base64"),
  contentType = "image/png",
): Promise<string> {
  return attachBrandAsset("logo", eventID, token, bytes, contentType);
}

/**
 * Uploads and attaches an event's banner (spec 032 FR-021); returns the signed
 * link it is served at.
 */
export async function attachEventBanner(
  eventID: string,
  token: string,
  bytes: Buffer = Buffer.from(PNG_64, "base64"),
  contentType = "image/png",
): Promise<string> {
  return attachBrandAsset("banner", eventID, token, bytes, contentType);
}

/**
 * Adds one guideline to an event through the Super Admin's content API. The
 * venue guidelines card, which also wears the banner, renders nothing for an
 * event without one.
 */
export async function createGuideline(
  token: string,
  eventID: string,
  description = "Bring a photo ID.",
): Promise<void> {
  const { status, data } = await request(`/super-admin/events/${eventID}/guidelines`, {
    method: "POST",
    token,
    body: JSON.stringify({ description, icon: null, position: 0 }),
  });
  if (status !== 201 && status !== 200) {
    throw new Error(`create guideline failed with ${status}: ${JSON.stringify(data)}`);
  }
}
