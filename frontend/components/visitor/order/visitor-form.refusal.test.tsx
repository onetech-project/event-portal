import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import { OrderForms } from "./visitor-form";
import { API_CODES } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-key";
import { THROTTLED } from "@/lib/ticket/availability";
import type { TicketOrderDetail, TicketOrderSlot } from "@/types/order/order";

/**
 * What the holder forms do with a refused checkout (spec 026 FR-016b).
 *
 * ITS OWN FILE because it is one question — where does each part of a refusal
 * land — and `visitor-form.test.tsx` is about seeding. The refusal arrives the
 * way it does in the browser: the real action, reading a stubbed API answer.
 */

const GENDERS = [
  { id: 1, name: "FEMALE" },
  { id: 2, name: "MALE" },
];

const HOLDER = {
  name: "Heather Higgins",
  email: "heather@example.com",
  phone: "144650550532",
  dob: "1990-10-09",
  gender_id: 1,
  gender: "FEMALE",
};

function slot(
  id: string,
  overrides: Partial<TicketOrderSlot> = {},
): TicketOrderSlot {
  return {
    id,
    ticket_type_name: "Regular",
    package_name: null,
    package_id: null,
    package_unit: null,
    ...HOLDER,
    ...overrides,
  };
}

function order(slots: TicketOrderSlot[]): TicketOrderDetail {
  return {
    order_id: "ORD-20260801-A1B2C3D4",
    status: "PENDING",
    total_amount: "550000.00",
    subtotal: "500000.00",
    fees: [],
    terms_agreed_at: "2026-08-01T10:00:30Z",
    expires_at: "2026-08-01T11:00:00Z",
    payment_started: false,
    slots,
    event: {
      name: "Jazz Night 2026",
      slug: "jazz-night-2026",
      venue: "Balai Sarbini",
      address: "Jakarta, Indonesia",
      start_date: "2026-09-26T08:00:00Z",
      end_date: "2026-09-27T14:00:00Z",
    },
    items: [],
    server_time: "2026-08-01T10:03:00Z",
    payment: null,
  };
}

/** The checkout answers with this; everything else succeeds. */
function refuseCheckout(status: number, body: unknown) {
  stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          String(url).includes("/ticket/checkout/")
            ? new Response(JSON.stringify(body), { status })
            : new Response(
                JSON.stringify({ code: 200000, message: "Success", data: {} }),
              ),
        ),
      ),
  );
}

function show(detail: TicketOrderDetail) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(queryKeys.genders, GENDERS);
  render(
    <QueryClientProvider client={client}>
      <OrderForms order={detail} />
    </QueryClientProvider>,
  );
}

async function continueToPayment() {
  await userEvent.click(
    await screen.findByRole("button", { name: /continue to payment/i }),
  );
}

/** The alert the form renders for itself — not a field's own. */
async function formAlert() {
  const form = screen.getByRole("form", { name: "Visitor registration" });
  const alerts = await within(form).findAllByRole("alert");
  return alerts.find((node) => node.tagName !== "SPAN");
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("OrderForms — a refused checkout", () => {
  /*
    The two refusals no input carries. Until 2026-09-17 the form set them as
    errors on paths nothing renders, returned, and the guest saw nothing at all.
  */
  it("shows a refusal about a slot, which no input carries, in the form's alert", async () => {
    refuseCheckout(400, {
      code: API_CODES.validation,
      message: "The visitor forms do not match the order's tickets.",
      data: { "attendees[0].id": "This slot does not belong to the order." },
    });
    show(order([slot("s1")]));

    await continueToPayment();

    expect(await formAlert()).toHaveTextContent(
      "This slot does not belong to the order.",
    );
  });

  it("places a holder refusal on the card that produced the payload entry", async () => {
    // A two-ticket bundle unit is ONE card fanning out to payload entries 0
    // and 1, so entry 2 is the second card's.
    const bundle = { package_id: "p1", package_unit: 1, package_name: "Duo" };
    refuseCheckout(400, {
      code: API_CODES.validation,
      message: "Some fields are missing or invalid.",
      data: { "attendees[2].dob": "Date of birth cannot be in the future." },
    });
    show(order([slot("s1", bundle), slot("s2", bundle), slot("s3")]));

    await continueToPayment();

    const dob = await screen.findAllByText(
      "Date of birth cannot be in the future.",
    );
    expect(dob).toHaveLength(1);
    const cards = screen.getAllByText("Date of birth");
    expect(cards[1].closest("label")).toContainElement(dob[0]);
    // Every field error landed, so there is nothing for the form to add.
    expect(await formAlert()).toBeUndefined();
  });

  it("words a throttled checkout with the one shared sentence", async () => {
    refuseCheckout(429, {
      code: API_CODES.rateLimited,
      message: "rate limit exceeded",
      data: null,
    });
    show(order([slot("s1")]));

    await continueToPayment();

    expect(await formAlert()).toHaveTextContent(THROTTLED.body);
  });
});
