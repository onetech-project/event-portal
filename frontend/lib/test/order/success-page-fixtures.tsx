/**
 * The confirmation screen's fixtures, shared by the two test files beside it
 * (frontend-architecture-refactor FR-033b, FR-034c).
 *
 * Extracted when the coverage passed the 500-line ceiling — the same split
 * `checkout-view` made, for the same reason and to the same place. The tests
 * stay colocated with their subject; only what several of them SHARE moves here.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";

import OrderDonePage from "@/app/(visitor)/events/(journey)/[slug]/orders/[orderNumber]/success/page";
import { getQueryClient } from "@/lib/query-client";
import type { TicketOrderDetail } from "@/types/order/order";

const routerMocks = vi.hoisted(() => ({
  replace: vi.fn(),
  notFoundRaised: vi.fn(),
}));
export const replace = routerMocks.replace;
export const notFoundRaised = routerMocks.notFoundRaised;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: routerMocks.replace, push: vi.fn() }),
  // The real one signals by throwing, and the page relies on that: nothing after
  // a redirect runs. A recording-only mock would let it render on regardless.
  redirect: (to: string) => {
    routerMocks.replace(to);
    throw new Error(`NEXT_REDIRECT;replace;${to}`);
  },
  // Same reason (FR-026c): `notFound()` throws so the route's `not-found.tsx`
  // renders instead of this page.
  notFound: () => {
    routerMocks.notFoundRaised();
    throw new Error("NEXT_NOT_FOUND");
  },
}));

export const PAID: TicketOrderDetail = {
  order_id: "ORD-20260801-A1B2C3D4",
  status: "PAID",
  total_amount: "550000.00",
  subtotal: "500000.00",
  fees: [{ name: "PPN (10%)", amount: "50000.00" }],
  terms_agreed_at: "2026-08-01T10:00:30Z",
  expires_at: "2026-08-01T10:15:00Z",
  payment_started: true,
  slots: [],
  event: {
    name: "Jazz Night 2026",
    slug: "jazz-night-2026",
    venue: "Balai Sarbini",
    address: "Jakarta, Indonesia",
    start_date: "2026-09-26T08:00:00Z",
    end_date: "2026-09-27T14:00:00Z",
  },
  items: [
    {
      kind: "ticket",
      ticket_type_name: "Regular",
      package_name: null,
      quantity: 2,
      unit_price: "200000.00",
      subtotal: "400000.00",
      admission_starts: ["2026-09-01T12:00:00Z"],
    },
    {
      kind: "package",
      ticket_type_name: null,
      package_name: "2-Day Bundle",
      quantity: 1,
      unit_price: "150000.00",
      subtotal: "150000.00",
      admission_starts: ["2026-09-01T12:00:00Z"],
    },
  ],
  server_time: "2026-08-01T10:03:00Z",
  payment: null,
};

export const EXPIRED: TicketOrderDetail = { ...PAID, status: "EXPIRED" };
export const CANCELLED: TicketOrderDetail = { ...PAID, status: "CANCELLED" };

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The order read goes through this application's own endpoint (FR-001), whose
 * handler unwraps the envelope on the server. The browser sees the payload.
 */
export function envelope(data: unknown) {
  return jsonResponse({ code: 200000, message: "Success", data });
}

/** The resend is a server action, so its stub answers the API's own envelope. */
export function apiEnvelope(data: unknown) {
  return jsonResponse({ code: 200000, message: "Success", data });
}

/** A fresh client per test so no cached order leaks between them. */
export function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryWrapper";
  return Wrapper;
}

/**
 * The page is a server component now (frontend-architecture-refactor FR-023): an async function whose
 * returned element is what a request would have produced. Awaiting it is how a
 * redirect becomes observable — it throws instead of returning.
 */
export async function renderDone(eventSlug = PAID.event.slug) {
  return render(
    await OrderDonePage({
      params: Promise.resolve({ slug: eventSlug, orderNumber: PAID.order_id }),
    }),
    { wrapper: wrapper() },
  );
}

export function resetSuccessPage() {
  vi.restoreAllMocks();
  notFoundRaised.mockClear();
  replace.mockClear();
  // The page builds its own client through `getQueryClient()` (FR-005r), which
  // under a DOM test environment is the browser singleton — so without this a
  // previous test's order is still cached.
  getQueryClient().clear();
}

// The mirror of the earlier screens' forwards: nothing has finished yet, so a
// guest who lands here early belongs back on the step they actually stopped at
// — the QR screen once payment has started, the holder forms before that
// (spec 011 FR-021).
