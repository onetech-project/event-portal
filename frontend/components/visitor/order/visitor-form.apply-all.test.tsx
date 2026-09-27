import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import { OrderForms } from "./visitor-form";
import { API_CODES } from "@/lib/api-client";
import { queryKeys } from "@/lib/query-key";
import type { TicketOrderDetail, TicketOrderSlot } from "@/types/order/order";

/**
 * "Apply these details to all tickets" on the first holder card (spec 011
 * FR-037).
 *
 * ITS OWN FILE because it is one question — what the other cards do while the
 * first card's details are being applied to them — and `visitor-form.test.tsx`
 * is about seeding. The switch is a LIVE mirror, not a one-off copy: while it
 * is on the other cards follow the first as the guest types and cannot be
 * edited, and turning it off hands them back holding what was copied.
 *
 * The mirrored values are real form state, not a display trick, which is why
 * the last group reads the payload the checkout actually sent.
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
    name: null,
    email: null,
    phone: null,
    dob: null,
    gender_id: null,
    gender: null,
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

/** The first card filled, the second never touched — the case the box is for. */
const FIRST_FILLED = order([slot("s1", HOLDER), slot("s2")]);

/** Every checkout request body, parsed; everything else answers success. */
let checkouts: unknown[] = [];

beforeEach(() => {
  vi.restoreAllMocks();
  checkouts = [];
  stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (String(url).includes("/ticket/checkout/")) {
        checkouts.push(JSON.parse(String(init?.body)));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ code: 200000, message: "Success", data: {} }),
        ),
      );
    }),
  );
});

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

const applyToAll = () =>
  screen.findByRole("switch", {
    name: /apply these details to all tickets/i,
  });
const names = () => screen.getAllByPlaceholderText(/as written on id card/i);
const emails = () => screen.getAllByPlaceholderText("name@example.com");
const phones = () => screen.getAllByPlaceholderText("081234567890");
const dobs = () => screen.getAllByPlaceholderText("DD/MM/YYYY");
const genders = () => screen.getAllByRole("combobox", { name: "Gender" });

describe("OrderForms — where the switch is offered", () => {
  it("is offered on an order with more than one card", async () => {
    show(FIRST_FILLED);

    expect(await applyToAll()).not.toBeChecked();
  });

  it("is not offered when there is only one card", async () => {
    show(order([slot("s1", HOLDER)]));
    await screen.findAllByRole("combobox", { name: "Gender" });

    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("is not offered for a single bundle, which is one card however many tickets", async () => {
    const duo = { package_id: "p1", package_unit: 1, package_name: "Duo" };
    show(order([slot("s1", duo), slot("s2", duo)]));
    await screen.findAllByRole("combobox", { name: "Gender" });

    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("OrderForms — while the switch is on", () => {
  it("copies every field of the first card into the others", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());

    expect(names()[1]).toHaveValue("Heather Higgins");
    expect(emails()[1]).toHaveValue("heather@example.com");
    expect(phones()[1]).toHaveValue("144650550532");
    expect(dobs()[1]).toHaveValue("09/10/1990");
    expect(genders()[1]).toHaveTextContent("Female");
  });

  it("locks the other cards and leaves the first editable", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());

    for (const field of [names, emails, phones, dobs, genders]) {
      expect(field()[0]).toBeEnabled();
      expect(field()[1]).toBeDisabled();
    }
  });

  it("carries the first card's edits into the others as the guest types", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.clear(names()[0]);
    await user.type(names()[0], "Someone Else");
    await user.clear(dobs()[0]);
    await user.type(dobs()[0], "01021985");

    expect(names()[1]).toHaveValue("Someone Else");
    expect(dobs()[1]).toHaveValue("01/02/1985");
  });

  it("carries a gender picked on the first card", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.click(genders()[0]);
    await user.click(await screen.findByRole("option", { name: "Male" }));

    expect(genders()[1]).toHaveTextContent("Male");
  });

  it("shows a problem once, on the first card, not again on every locked copy", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.clear(names()[0]);
    await user.tab();

    expect(await screen.findAllByText("Full name is required.")).toHaveLength(
      1,
    );
  });

  it("shows a retired gender the first card holds on the locked copies too", async () => {
    const user = userEvent.setup();
    show(
      order([
        slot("s1", { ...HOLDER, gender_id: 99, gender: "PREFER_NOT_TO_SAY" }),
        slot("s2"),
      ]),
    );

    await user.click(await applyToAll());

    // The master list no longer offers it, so without the first card's
    // (id, name) pair the copy would hold the id and read "Select" (FR-031).
    expect(genders()[1]).toHaveTextContent("Prefer_not_to_say");
  });
});

describe("OrderForms — turning it off", () => {
  it("unlocks the other cards and leaves them holding the copied details", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.click(await applyToAll());

    expect(names()[1]).toBeEnabled();
    expect(names()[1]).toHaveValue("Heather Higgins");
  });

  it("stops following the first card", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.click(await applyToAll());
    await user.type(names()[0], " Jr");

    expect(names()[0]).toHaveValue("Heather Higgins Jr");
    expect(names()[1]).toHaveValue("Heather Higgins");
  });
});

describe("OrderForms — what the checkout receives", () => {
  it("sends the first card's details for every ticket, each under its own slot", async () => {
    const user = userEvent.setup();
    show(FIRST_FILLED);

    await user.click(await applyToAll());
    await user.click(
      await screen.findByRole("button", { name: /continue to payment/i }),
    );

    await vi.waitFor(() => expect(checkouts).toHaveLength(1));
    const holder = {
      name: "Heather Higgins",
      email: "heather@example.com",
      phone: "144650550532",
      dob: "1990-10-09",
      gender_id: 1,
    };
    expect(checkouts[0]).toEqual({
      attendees: [
        { id: "s1", ...holder },
        { id: "s2", ...holder },
      ],
    });
  });

  it("puts a refusal of a locked copy on the first card, where it can be fixed", async () => {
    // The real case: the first card was restored holding a gender retired since,
    // and the server accepts a retired gender only on the slot that already
    // holds it (FR-031). The copy is refused — on a card the guest cannot edit.
    stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              String(url).includes("/ticket/checkout/")
                ? {
                    code: API_CODES.validation,
                    message: "Some fields are missing or invalid.",
                    data: { "attendees[1].gender": "Select a valid gender." },
                  }
                : { code: 200000, message: "Success", data: {} },
            ),
            { status: String(url).includes("/ticket/checkout/") ? 400 : 200 },
          ),
        ),
      ),
    );
    const user = userEvent.setup();
    show(
      order([
        slot("s1", { ...HOLDER, gender_id: 99, gender: "PREFER_NOT_TO_SAY" }),
        slot("s2"),
      ]),
    );

    await user.click(await applyToAll());
    await user.click(
      await screen.findByRole("button", { name: /continue to payment/i }),
    );

    const refusal = await screen.findAllByText("Select a valid gender.");
    expect(refusal).toHaveLength(1);
    expect(screen.getAllByText("Gender")[0].closest("label")).toContainElement(
      refusal[0],
    );
  });
});
