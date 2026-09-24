import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import OrderPage from "./page";
import { getQueryClient } from "@/lib/query-client";
import type { TicketOrderDetail } from "@/types/order/order";

import {
  envelope,
  fillCard,
  findContinueButton,
  HELD,
  PENDING,
  RESTORED,
  PHONE,
  registrationFetch,
  renderOrder,
} from "@/lib/test/order/order-fixtures";

/**
 * The registration step for a plain order: one visitor card per slot, what the
 * form refuses, and what reaches the server on Continue.
 *
 * Bundles collapse several slots into one card and fan back out on submit,
 * which is a different enough shape to live in `page.bundle.test.tsx` beside
 * this file. Split at the 500-line ceiling (frontend-architecture-refactor FR-033b).
 */

const replace = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push }),
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT;replace;${to}`);
  },
}));

beforeEach(() => {
  vi.restoreAllMocks();
  replace.mockClear();
  push.mockClear();
  // One test below renders the page itself, which builds its own client through
  // `getQueryClient()` (frontend-architecture-refactor FR-005r) — the browser singleton under a DOM
  // test environment. Clearing it keeps one test's order out of the next.
  getQueryClient().clear();
});

describe("order page — registration phase (payment not started)", () => {
  it("shows one visitor card per slot, empty when the slots hold nothing, and no buyer card", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);

    // Two slots → two cards. HELD's slots carry nulls — an order nobody has
    // submitted — so the cards are empty. This is FR-030's last clause, NOT the
    // old "a revisit always shows empty forms" rule it replaced: a revisit shows
    // whatever the slots hold, and here they hold nothing.
    const nameInputs = await screen.findAllByPlaceholderText(
      /as written on id card/i,
    );
    expect(nameInputs).toHaveLength(2);
    for (const input of nameInputs) {
      expect(input).toHaveValue("");
    }
    // Spec 011: the separate buyer form is gone — the first card's holder is
    // the primary contact.
    expect(screen.queryByText(/buyer contact/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("img", { name: /QRIS code/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /continue to payment/i }),
    ).toBeInTheDocument();
  });

  /**
   * Spec 011 FR-030 (clarified 2026-08-19). The defect this feature fixes: a
   * checkout whose forms committed and whose gateway leg then failed leaves the
   * order PENDING with payment_started false — indistinguishable, from this
   * screen's point of view, from a plain reload. So the screen does not ask why
   * the guest is back; it renders what the order holds.
   */
  it("brings back the stored details when the order's slots carry them", async () => {
    stubGlobal("fetch", registrationFetch(RESTORED));

    renderOrder(PENDING.event.slug, RESTORED);

    const names = await screen.findAllByPlaceholderText(
      /as written on id card/i,
    );
    expect(names[0]).toHaveValue("Heather Higgins");
    expect(names[1]).toHaveValue("Second Holder");
    expect(screen.getAllByPlaceholderText("name@example.com")[0]).toHaveValue(
      "heather@example.com",
    );
    // Stored date-only, rendered in the field's own format.
    expect(screen.getAllByPlaceholderText("DD/MM/YYYY")[0]).toHaveValue(
      "09/10/1990",
    );
    // FR-009 unchanged: valid on arrival means enabled on arrival. Awaited, as
    // every other enabled check here is: the resolver settles `isValid` after
    // mount, so a one-shot read races it and loses on a loaded machine.
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /continue to payment/i }),
      ).toBeEnabled(),
    );
  });

  /**
   * FR-022 already promised the guest could still see what they had entered
   * behind the end-of-journey dialog. That held only until they reloaded;
   * FR-030 is what finally makes it true afterwards.
   */
  it("renders the forms filled behind the end-of-journey dialog on an ended order", async () => {
    const expired: TicketOrderDetail = { ...RESTORED, status: "EXPIRED" };
    stubGlobal("fetch", registrationFetch(expired));

    renderOrder(PENDING.event.slug, expired);

    await screen.findByRole("heading", { name: /time's up/i });
    const names = await screen.findAllByPlaceholderText(
      /as written on id card/i,
    );
    expect(names[0]).toHaveValue("Heather Higgins");
  });

  it("pins the delivery notice to the first holder card only", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);

    // Two cards, ONE chip (FR-011, clarified 2026-08-06): it rides the FIRST
    // card's header, top right (Figma 206-1804).
    const nameInputs = await screen.findAllByPlaceholderText(
      /as written on id card/i,
    );
    expect(nameInputs).toHaveLength(2);
    const chip = screen.getByText(
      "The invoice and e-ticket will be sent via email",
    );
    expect(
      nameInputs[0].closest<HTMLElement>('[data-slot="card"]'),
    ).toContainElement(chip);
    expect(
      nameInputs[1].closest<HTMLElement>('[data-slot="card"]'),
    ).not.toContainElement(chip);
    // The page-top banner is gone — the chip is the only delivery notice.
    expect(
      screen.queryByText(/emailed to each ticket holder/i),
    ).not.toBeInTheDocument();
  });

  it("marks every field of every card as required", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    await screen.findAllByPlaceholderText(/as written on id card/i);

    // 2 cards × 5 fields, each label carrying the visual asterisk plus the
    // screen-reader-only "(required)" (spec 011 US1-AS3).
    expect(screen.getAllByText("*")).toHaveLength(10);
    expect(screen.getAllByText("(required)")).toHaveLength(10);
  });

  it("renders the Figma 12-4456 summary: event box, QRIS radio, no hold countdown", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    await screen.findAllByPlaceholderText(/as written on id card/i);

    // Event box carries venue, address, and gate-open time from the API.
    expect(screen.getByText("Balai Sarbini")).toBeInTheDocument();
    expect(screen.getByText("Jakarta, Indonesia")).toBeInTheDocument();
    expect(screen.getByText(/gate opens at .* WIB/i)).toBeInTheDocument();

    // FR-013 and FR-014 as amended 2026-08-13: the card carries neither the
    // Booking ID nor a per-unit price. Both are absence assertions, so each
    // leans on the rendered positives above (venue, gate time) and the QRIS
    // radio below — a panel that failed to render would otherwise satisfy them
    // both at once (research R30).
    expect(screen.queryByText(PENDING.order_id)).not.toBeInTheDocument();
    expect(screen.queryByText(/ORD-/)).not.toBeInTheDocument();

    // HELD's line is Regular x2 at 250.000, subtotal 500.000. The unit price is
    // the one figure that must NOT appear, and 250.000 collides with none of
    // the line subtotal (500.000), the fee (50.000), or the total (550.000).
    // "Regular" also names each holder card on this step, so the panel's copy
    // is one of several — getAllByText, not getByText.
    expect(screen.getAllByText("Regular").length).toBeGreaterThan(0);
    expect(screen.getByText("x2")).toBeInTheDocument();
    expect(screen.queryByText(/Rp\s?250[.,]000/)).not.toBeInTheDocument();

    // QRIS is a pre-selected radio — the sole payment method.
    expect(screen.getByRole("radio", { name: /pay with qris/i })).toBeChecked();

    // The order-hold countdown box is gone from this step.
    expect(screen.queryByText(/complete purchase/i)).not.toBeInTheDocument();

    // No fee reaches this step in ANY form (spec 011 FR-016, constitution
    // v4.0.0): not as itemized rows, and not folded into the closing figure.
    // HELD's subtotal (500.000) and total (550.000) differ and it carries a
    // real fee, so each assertion below is the rule doing the work rather than
    // missing data — on equal figures they would all pass regardless.
    expect(HELD.subtotal).not.toBeNull();
    expect(HELD.subtotal).not.toBe(HELD.total_amount);

    expect(screen.queryByText("Ticket Total")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Subtotal \(/)).not.toBeInTheDocument();
    expect(screen.queryByText("PPN (10%)")).not.toBeInTheDocument();

    // The pre-fee subtotal, under a heading that still reads Total payment
    // (FR-016a) and a note that no longer claims the fees are already in it.
    expect(screen.getByText(/total payment/i)).toBeInTheDocument();
    expect(screen.getByTestId("order-total-figure")).toHaveTextContent(
      "Rp 500.000",
    );
    expect(screen.getByText(/Excludes taxes and fees/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/includes all taxes and fees/i),
    ).not.toBeInTheDocument();

    // The fee-inclusive figure appears nowhere on this step — the assertion
    // that would have caught the reported defect.
    expect(screen.queryByText("Rp 550.000")).not.toBeInTheDocument();
  });

  it("enables Continue only once every field of every card is valid", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    const button = await findContinueButton();

    // FR-009: gated from the start.
    expect(button).toBeDisabled();

    const user = userEvent.setup();
    await fillCard(user, 0, { name: "Siti Rahayu", email: "siti@example.com" });
    // One card done, the other still empty: still gated.
    expect(button).toBeDisabled();

    await fillCard(user, 1, {
      name: "Budi Visitor",
      email: "budi@example.com",
    });
    await waitFor(() => expect(button).toBeEnabled());

    // Clearing any field re-arms the gate.
    await user.clear(
      screen.getAllByPlaceholderText(/as written on id card/i)[0],
    );
    await waitFor(() => expect(button).toBeDisabled());
  });

  it("reveals errors on untouched fields when the gate is clicked, and posts nothing", async () => {
    const fetchSpy = registrationFetch(HELD);
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, HELD);
    await findContinueButton();

    // The wrapper around the disabled button catches the click and runs
    // trigger() — the "attempted to proceed" moment (US2-AS5).
    const user = userEvent.setup();
    await user.click(screen.getByTestId("continue-gate"));

    // Untouched fields now show their errors…
    expect(await screen.findAllByText("Select a gender.")).toHaveLength(2);
    expect(screen.getAllByText("Full name is required.")).toHaveLength(2);
    expect(
      screen.getAllByText("Enter a phone number of 12-15 digits."),
    ).toHaveLength(2);
    expect(screen.getAllByText("Date of birth is required.")).toHaveLength(2);
    // …and nothing was submitted.
    expect(
      fetchSpy.mock.calls.some((args) =>
        String(args[0]).includes("/ticket/checkout/"),
      ),
    ).toBe(false);
  });

  it("rejects a phone number outside 12-15 digits with the exact message", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    const phones = await screen.findAllByPlaceholderText("081234567890");
    // The numeric mobile keyboard (FR-006); the mask and schema do the rest.
    expect(phones[0]).toHaveAttribute("inputmode", "numeric");

    const user = userEvent.setup();
    // Eleven digits — an ordinary local-form Indonesian number, and the case
    // the 2026-08-13 floor added. Under the old 10-digit floor this passed, so
    // it is the input that distinguishes the two rules; a shorter value would
    // have been rejected either way and would prove nothing.
    await user.type(phones[0], "08123456789");
    await user.tab(); // mode "onTouched": the error appears on leaving the field.

    expect(
      await screen.findByText("Enter a phone number of 12-15 digits."),
    ).toBeInTheDocument();

    // The same subscriber number in international form is twelve digits and
    // clears it. Nothing normalises between the two spellings — the floor is
    // counted on what was typed.
    await user.clear(phones[0]);
    await user.type(phones[0], "628123456789");
    await waitFor(() =>
      expect(
        screen.queryByText("Enter a phone number of 12-15 digits."),
      ).not.toBeInTheDocument(),
    );
  });

  // The old field was a bare `type="tel"` input, which is only a keyboard hint:
  // letters typed straight through and sat there until the schema complained on
  // blur. The mask is what actually keeps them out (clarified 2026-08-07).
  it("drops everything that is not a digit as it is typed", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    const phones = await screen.findAllByPlaceholderText("081234567890");
    const user = userEvent.setup();

    await user.type(phones[0], "abc0812-345 def6789");
    // Eleven digits: the mask filters characters, it does NOT enforce the
    // 12-digit floor. There is deliberately no typing floor — a guest cannot be
    // stopped mid-number at digit 11 — so the length is checked on submit and
    // this value is legitimately still too short at this point.
    expect(phones[0]).toHaveValue("08123456789");

    // FR-006 keeps whichever form the guest chose, so the local and
    // international spellings stay DIFFERENT values — nothing is normalised.
    await user.clear(phones[0]);
    await user.type(phones[0], "+62 812-3456-789");
    expect(phones[0]).toHaveValue("628123456789");

    // 15 digits is the ceiling; typing past it is ignored, not rejected.
    await user.clear(phones[0]);
    await user.type(phones[0], "08123456789012345");
    expect(phones[0]).toHaveValue("081234567890123");
  });

  it("types date of birth as masked DD/MM/YYYY with no calendar control", async () => {
    stubGlobal("fetch", registrationFetch(HELD));

    renderOrder(PENDING.event.slug, HELD);
    const dobs = await screen.findAllByPlaceholderText("DD/MM/YYYY");
    // A text field, not the native picker (clarified 2026-08-06).
    expect(dobs[0]).toHaveAttribute("inputmode", "numeric");
    expect(dobs[0]).not.toHaveAttribute("type", "date");

    // Digits alone produce the separators.
    const user = userEvent.setup();
    await user.type(dobs[0], "31121999");
    expect(dobs[0]).toHaveValue("31/12/1999");

    // A date that does not exist on the calendar is rejected…
    await user.clear(dobs[0]);
    await user.type(dobs[0], "31022000");
    await user.tab();
    expect(
      await screen.findByText("Enter a real calendar date."),
    ).toBeInTheDocument();

    // …as is a future one, while TODAY is accepted (spec edge case).
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    const today = `${pad(now.getDate())}${pad(now.getMonth() + 1)}${now.getFullYear()}`;
    await user.clear(dobs[0]);
    await user.type(
      dobs[0],
      `${pad(now.getDate())}${pad(now.getMonth() + 1)}${now.getFullYear() + 1}`,
    );
    await user.tab();
    expect(
      await screen.findByText("Date of birth cannot be in the future."),
    ).toBeInTheDocument();

    await user.clear(dobs[0]);
    await user.type(dobs[0], today);
    await user.tab();
    await waitFor(() =>
      expect(
        screen.queryByText("Date of birth cannot be in the future."),
      ).not.toBeInTheDocument(),
    );
  });

  it("submits one attendee per slot and no buyer keys", async () => {
    const fetchSpy = registrationFetch(HELD);
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, HELD);
    const button = await findContinueButton();

    const user = userEvent.setup();
    await fillCard(user, 0, {
      name: "Siti Rahayu",
      email: "siti@example.com",
      dob: "1995-05-05",
    });
    await fillCard(user, 1, {
      name: "Budi Visitor",
      email: "budi@example.com",
      dob: "2000-01-31",
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args: unknown[]) =>
        String(args[0]).includes(`/ticket/checkout/${HELD.order_id}`),
      );
      expect(call).toBeDefined();
      const body = JSON.parse(String(call?.[1]?.body));
      // Spec 011: attendees only — the server derives the primary contact
      // from the topmost form via canonical slot order.
      expect(Object.keys(body)).toEqual(["attendees"]);
      expect(body.attendees).toHaveLength(2);
      expect(body.attendees[0]).toMatchObject({
        id: HELD.slots[0].id,
        name: "Siti Rahayu",
        email: "siti@example.com",
        phone: PHONE,
        dob: "1995-05-05",
        // The identifier, not the name (spec 011 FR-034): the select exchanges
        // strings and the wire takes the number.
        gender_id: 1,
      });
      expect(body.attendees[1]).toMatchObject({
        id: HELD.slots[1].id,
        name: "Budi Visitor",
        email: "budi@example.com",
        dob: "2000-01-31",
      });
    });
  });

  it("shows no forms once payment has started — that step is over", async () => {
    // `envelope`, not `unwrapped`: the page reads through the SERVER wrapper,
    // which is the thing that unwraps. The client query below sees the other
    // shape because its handler already did.
    stubGlobal("fetch", vi.fn().mockResolvedValue(envelope(PENDING)));

    // Spec 011 FR-020: the QR has an address of its own, so this page has
    // nothing left to render for a started order and forwards instead — and it
    // does so on the SERVER now (frontend-architecture-refactor FR-010d), so the forms are never
    // produced at all rather than painted and replaced.
    await expect(
      OrderPage({
        params: Promise.resolve({
          slug: PENDING.event.slug,
          orderNumber: PENDING.order_id,
        }),
      }),
    ).rejects.toThrow(/NEXT_REDIRECT/);

    // Nothing was rendered to assert against, and that IS the assertion: the
    // page throws its redirect instead of returning an element, so the forms
    // are never produced. The client guard this replaces had to render a spinner
    // in their place and hope its effect fired before anyone looked.
    expect(document.body.textContent).toBe("");
  });
});
