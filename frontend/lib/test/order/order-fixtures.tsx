/**
 * Test scaffolding for the order screens (frontend-architecture-refactor FR-034c).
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
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { mock } from "bun:test";

import { OrderView } from "@/components/visitor/order/order-view";
import { queryKeys } from "@/lib/query-key";
import type { TicketOrderDetail } from "@/types/order/order";
import type { GenderOption } from "@/types/order/visitor";

/**
 * The order page's fixtures and render helpers, shared by the two test files
 * beside it (frontend-architecture-refactor FR-033b).
 *
 * Split out because the coverage outgrew the 500-line ceiling. The order page
 * is the busiest screen in the guest journey — four arrival states, two order
 * shapes, and a registration step with bundle fan-out — and one file holding
 * all of it ran to 1,229 lines. The alternative to sharing was copying 130
 * lines of fixture into each half, which is where two copies drift.
 *
 * NOT named `.test.`, deliberately: it holds no cases, and the runner would
 * collect a file with nothing to run.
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
      // Coherent with the order's money above: 2 x 250.000 = the 500.000
      // subtotal, + the 50.000 fee = the 550.000 total that is charged. It
      // previously read 2 x 275.000 = 550.000, which made the lines sum to the
      // grand total and left the order's own subtotal unaccounted for — and
      // put a stray "Rp 550.000" on the forms step that had nothing to do with
      // the fee-inclusive figure.
      unit_price: "250000.00",
      subtotal: "500000.00",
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

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Two response shapes, because there are now two kinds of caller (frontend-architecture-refactor).
 *
 * `envelope` is the API's own — still what a server action sees, since the
 * server wrapper is what unwraps it. `unwrapped` is what the BROWSER sees from
 * this application's own endpoints, whose handlers already did the unwrapping
 * on the server, where the address is.
 */
export function envelope(data: unknown) {
  return jsonResponse({ code: 200000, message: "Success", data });
}

export function unwrapped(data: unknown) {
  return jsonResponse(data);
}

/**
 * A fresh client per test so no cached order leaks between them.
 *
 * `seed` stands in for the server's dehydration (frontend-architecture-refactor FR-005r): the screen
 * reads its order and the gender list out of the cache now rather than taking
 * them as props, so a test that renders it has to prime the same entries the
 * page would have shipped.
 */
export function wrapper(seed?: (client: QueryClient) => void) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  seed?.(client);
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "TestQueryWrapper";
  return Wrapper;
}

// OrderView rather than a page: the page is a server component now, and what it
// fetches reaches the view through the query cache it dehydrates into the page
// (frontend-architecture-refactor FR-005r). Seeding both entries here is that hydration — each test
// primes the same order it stubs, because the server would have.
export function renderOrder(
  eventSlug = PENDING.event.slug,
  initialOrder: TicketOrderDetail = PENDING,
) {
  return render(
    <OrderView eventSlug={eventSlug} orderNumber={PENDING.order_id} />,
    {
      wrapper: wrapper((client) => {
        client.setQueryData(queryKeys.order(PENDING.order_id), initialOrder);
        client.setQueryData(queryKeys.genders, GENDERS);
      }),
    },
  );
}

// --- The registration phase (spec 011, superseding 008 US5) ------------------
//
// One visitor card per slot group and nothing else: the buyer form is gone,
// and delivery is per ticket holder.

export const HELD: TicketOrderDetail = {
  ...PENDING,
  payment_started: false,
  payment: null,
  terms_agreed_at: "2026-08-01T10:00:30Z",
  expires_at: "2026-08-01T11:00:00Z",
  slots: [
    {
      id: "51111111-1111-1111-1111-111111111111",
      ticket_type_name: "Regular",
      package_name: null,
      package_id: null,
      package_unit: null,
      name: null,
      email: null,
      phone: null,
      dob: null,
      gender_id: null,
      gender: null,
    },
    {
      id: "52222222-2222-2222-2222-222222222222",
      ticket_type_name: "Regular",
      package_name: null,
      package_id: null,
      package_unit: null,
      name: null,
      email: null,
      phone: null,
      dob: null,
      gender_id: null,
      gender: null,
    },
  ],
};

/**
 * A held order for ONE bundle unit containing two constituent tickets
 * (spec 010 US1): the registration step must show a single bundle-titled
 * visitor form whose values fan out to both slots.
 */
/**
 * The same held order after a checkout that saved every holder and then failed
 * at the gateway (spec 011 FR-030). PENDING, no payment code, details stored —
 * the state the reported defect showed blank.
 */
export const RESTORED: TicketOrderDetail = {
  ...HELD,
  slots: [
    {
      ...HELD.slots[0],
      name: "Heather Higgins",
      email: "heather@example.com",
      phone: "144650550532",
      dob: "1990-10-09",
      gender_id: 1,
      gender: "FEMALE",
    },
    {
      ...HELD.slots[1],
      name: "Second Holder",
      email: "second@example.com",
      phone: "081234509876",
      dob: "1990-03-02",
      gender_id: 2,
      gender: "MALE",
    },
  ],
};

export const BUNDLE_PACKAGE_ID = "9f2c1111-1111-1111-1111-111111111111";
export const BUNDLE_HELD: TicketOrderDetail = {
  ...HELD,
  items: [
    {
      kind: "package",
      ticket_type_name: null,
      package_name: "2-Day Bundle",
      quantity: 1,
      unit_price: "550000.00",
      subtotal: "550000.00",
      admission_starts: ["2026-09-01T12:00:00Z"],
    },
  ],
  slots: [
    {
      id: "61111111-1111-1111-1111-111111111111",
      ticket_type_name: "Day 1 Pass",
      package_name: "2-Day Bundle",
      package_id: BUNDLE_PACKAGE_ID,
      package_unit: 1,
      name: null,
      email: null,
      phone: null,
      dob: null,
      gender_id: null,
      gender: null,
    },
    {
      id: "62222222-2222-2222-2222-222222222222",
      ticket_type_name: "Day 2 Pass",
      package_name: "2-Day Bundle",
      package_id: BUNDLE_PACKAGE_ID,
      package_unit: 1,
      name: null,
      email: null,
      phone: null,
      dob: null,
      gender_id: null,
      gender: null,
    },
  ],
};

/**
 * The gender master list (GET /ticket/genders) the form's options load from.
 *
 * Typed against the real shape now that it is passed as a prop rather than only
 * fed to an untyped fetch stub — which is how it came to carry UUID strings for
 * an `id` the API answers as a number.
 */
export const GENDERS: GenderOption[] = [
  { id: 1, name: "FEMALE" },
  { id: 2, name: "MALE" },
];

/**
 * A valid spec-011 phone (FR-006, clarified 2026-08-07, floor raised
 * 2026-08-13): 12-15 digits, stored exactly as typed. The local `08…` form is
 * what this fixture enters, so it is also what the payload carries — the form
 * normalises nothing. Twelve digits is now the minimum, which this value meets
 * exactly.
 */
export const PHONE = "081234567890";

/**
 * URL-routed fetch stub for the registration phase: the gender master list, a
 * successful checkout, and the given order for everything else. A fresh
 * Response per call, so no body is ever consumed twice.
 */
export function registrationFetch(order: TicketOrderDetail) {
  return mock().mockImplementation((url: string) => {
    if (String(url).includes("/ticket/genders")) {
      return Promise.resolve(envelope(GENDERS));
    }
    if (String(url).includes("/ticket/checkout/")) {
      return Promise.resolve(
        envelope({
          order_id: order.order_id,
          qr_string: "QR",
          expires_at: "2026-08-01T10:17:00Z",
          qr_image_url: `/api/v1/ticket/order/${order.order_id}/qris.png`,
        }),
      );
    }
    // The order read: through this application's own endpoint, so already
    // unwrapped by the time the browser sees it.
    return Promise.resolve(unwrapped(order));
  });
}

/** Fills visitor card `index` (name/email/phone/dob/gender) with valid values. */
export async function fillCard(
  user: ReturnType<typeof userEvent.setup>,
  index: number,
  person: { name: string; email: string; dob?: string },
) {
  const names = screen.getAllByPlaceholderText(/as written on id card/i);
  const emails = screen.getAllByPlaceholderText("name@example.com");
  const phones = screen.getAllByPlaceholderText("081234567890");
  const dobs = screen.getAllByPlaceholderText("DD/MM/YYYY");
  const genders = screen.getAllByRole("combobox");
  await user.type(names[index], person.name);
  await user.type(emails[index], person.email);
  await user.type(phones[index], PHONE);
  // Fixtures keep the wire's ISO date; the field is typed as DD/MM/YYYY and
  // the form converts back to ISO on submit.
  const [year, month, day] = (person.dob ?? "2000-01-31").split("-");
  await user.type(dobs[index], `${day}/${month}/${year}`);
  // Gender is the design-system Select: choosing means opening it and
  // clicking an option.
  await user.click(genders[index]);
  await user.click(await screen.findByRole("option", { name: "Female" }));
}

/** Waits for the registration phase to mount and returns its submit button. */
export async function findContinueButton() {
  return await screen.findByRole("button", { name: /continue to payment/i });
}
