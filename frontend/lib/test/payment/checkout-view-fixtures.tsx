/**
 * Test scaffolding for the payment screen (frontend-architecture-refactor FR-034c).
 *
 * Under `lib/test/<domain>/` rather than beside its subject: a fixture module is
 * a helper, and `lib/` is where this contract puts helpers. Beside the route it
 * supports it also reads as application code to anything scanning the tree,
 * which is how a test-only module ends up imported by a page.
 *
 * The tests themselves stay colocated with their subjects (FR-034) — that rule
 * is about tests, not about the scaffolding several of them share.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { Component, type ReactNode } from "react";

import { CheckoutView } from "@/components/visitor/payment/checkout-view";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * The QRIS screen's fixtures, shared by the two test files beside it
 * (frontend-architecture-refactor FR-033b).
 *
 * Extracted when the coverage passed the 500-line ceiling. The screen has more
 * states than its size suggests — awaiting payment, two forwards, an
 * undismissable dialog, an expiring countdown, and an order that does not
 * exist — and each needs the same order fixture in a different status.
 *
 * Not named `.test.`: it holds no cases.
 */

export const PENDING: TicketOrderDetail = {
  order_id: "ORD-20260801-A1B2C3D4",
  status: "PENDING",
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
      unit_price: "275000.00",
      subtotal: "550000.00",
      admission_starts: ["2026-09-01T12:00:00Z"],
    },
  ],
  server_time: "2026-08-01T10:03:00Z",
  payment: {
    method: "QRIS",
    provider: "manjo",
    amount: "550000.00",
    expires_at: "2026-08-01T10:15:00Z",
    qr_image_path: "/api/v1/orders/ORD-20260801-A1B2C3D4/qris.png",
  },
};

export const PAID: TicketOrderDetail = {
  ...PENDING,
  status: "PAID",
  payment: null,
};
export const EXPIRED: TicketOrderDetail = {
  ...PENDING,
  status: "EXPIRED",
  payment: null,
};
/** Payment never started — this guest belongs back on the holder forms. */
export const HELD: TicketOrderDetail = {
  ...PENDING,
  payment_started: false,
  payment: null,
};

export const FORMS_PATH = `/events/${PENDING.event.slug}/orders/${PENDING.order_id}`;
export const DONE_PATH = `${FORMS_PATH}/success`;

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * The order read goes through this application's own endpoint now (frontend-architecture-refactor
 * FR-001), and that handler unwraps the API's envelope on the server — where
 * the address is. What reaches the browser is the payload itself.
 */
export function envelope(data: unknown) {
  return jsonResponse(data);
}

/**
 * The boundary the framework provides and a bare `render()` does not.
 *
 * `notFound()` refuses a screen by THROWING (FR-026c), and in the running
 * application that throw is caught by the segment's own boundary, which renders
 * `not-found.tsx` instead. Under test there was no boundary at all, so the throw
 * escaped React's render into the environment — and because the screen calls
 * `notFound()` from a re-render triggered by the resolved order query rather
 * than from the initial one, it escaped ASYNCHRONOUSLY, outside any test's call
 * stack. React reported it as an uncaught exception.
 *
 * The cost was not a failing test. All 843 tests passed and the runner exited
 * **1** on two unhandled errors, which made the commit gate refuse every commit
 * regardless of the change in it — a gate that always says no is worth exactly
 * as much as one that always says yes.
 *
 * It catches the not-found signal and NOTHING else. A genuine render error must
 * still reach the runner, or this boundary would hide the failures the suite
 * exists to find.
 */
class NotFoundBoundary extends Component<
  { children: ReactNode },
  { raised: boolean }
> {
  state = { raised: false };

  static getDerivedStateFromError(error: unknown) {
    if (error instanceof Error && error.message === "NEXT_NOT_FOUND") {
      return { raised: true };
    }
    throw error;
  }

  render() {
    return this.state.raised ? null : this.props.children;
  }
}

/** A fresh client per test so no cached order leaks between them. */
export function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <NotFoundBoundary>{children}</NotFoundBoundary>
    </QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryWrapper";
  return Wrapper;
}

// CheckoutView rather than the default export: the page's route-param
// unwrapping uses `use()`, which does not settle under this test DOM.
export function renderCheckout(eventSlug = PENDING.event.slug) {
  return render(
    <CheckoutView eventSlug={eventSlug} orderNumber={PENDING.order_id} />,
    { wrapper: wrapper() },
  );
}
