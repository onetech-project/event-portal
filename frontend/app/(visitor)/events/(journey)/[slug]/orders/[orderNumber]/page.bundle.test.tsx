import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobal } from "@/lib/test/globals";

import {
  BUNDLE_HELD,
  BUNDLE_PACKAGE_ID,
  envelope,
  fillCard,
  findContinueButton,
  GENDERS,
  HELD,
  jsonResponse,
  PENDING,
  registrationFetch,
  renderOrder,
  unwrapped,
} from "@/lib/test/order/order-fixtures";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * A bundle unit collapses into ONE visitor card, and fans back out to one
 * payload entry per slot on submit (spec 010 US1) — so every ticket in the unit
 * stores the same visitor while the wire contract stays per-slot.
 *
 * Beside `page.registration.test.tsx`, which covers the same step for plain
 * tickets. Split at the 500-line ceiling (frontend-architecture-refactor FR-033b).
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
});

// --- Spec 010 US1: a bundle unit collapses into one visitor form -------------

describe("order page — registration phase with a bundle", () => {
  it("collapses a bundle unit into ONE form titled with the bundle name", async () => {
    stubGlobal("fetch", registrationFetch(BUNDLE_HELD));

    renderOrder(PENDING.event.slug, BUNDLE_HELD);

    // A single bundle card — not one card per constituent slot.
    expect(
      await screen.findAllByPlaceholderText(/as written on id card/i),
    ).toHaveLength(1);
    // The card's title is the bundle's ("2-Day Bundle" also sits in the order
    // summary, so scope to card titles), with the pass count as its badge;
    // constituent ticket-type names do not appear as card titles.
    const cardTitles = Array.from(
      document.querySelectorAll('[data-slot="card-title"]'),
    ).map((el) => el.textContent ?? "");
    expect(cardTitles.some((title) => title.includes("2-Day Bundle"))).toBe(
      true,
    );
    expect(screen.getByText(/2 tickets/i)).toBeInTheDocument();
    expect(screen.queryByText("Day 1 Pass")).not.toBeInTheDocument();
    expect(screen.queryByText("Day 2 Pass")).not.toBeInTheDocument();
  });

  it("fans the single bundle form out to one payload entry per slot", async () => {
    const fetchSpy = registrationFetch(BUNDLE_HELD);
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, BUNDLE_HELD);
    const button = await findContinueButton();

    const user = userEvent.setup();
    await fillCard(user, 0, {
      name: "Bundle Visitor",
      email: "visitor@example.com",
      dob: "2000-01-31",
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args: unknown[]) =>
        String(args[0]).includes(`/ticket/checkout/${BUNDLE_HELD.order_id}`),
      );
      expect(call).toBeDefined();
      const body = JSON.parse(String(call?.[1]?.body));
      // One form, two slots: identical visitor data on both entries (FR-003),
      // each carrying its own slot id — and nothing but attendees in the body.
      expect(Object.keys(body)).toEqual(["attendees"]);
      expect(body.attendees).toHaveLength(2);
      expect(body.attendees.map((a: { id: string }) => a.id)).toEqual([
        BUNDLE_HELD.slots[0].id,
        BUNDLE_HELD.slots[1].id,
      ]);
      for (const attendee of body.attendees) {
        expect(attendee.name).toBe("Bundle Visitor");
        expect(attendee.email).toBe("visitor@example.com");
        expect(attendee.dob).toBe("2000-01-31");
        expect(attendee.gender_id).toBe(1);
      }
    });
  });

  it("keeps one form per standalone ticket next to the collapsed bundle (mixed order)", async () => {
    // Standalone slots come first on the wire (ORDER BY package_id NULLS FIRST).
    const MIXED_HELD: TicketOrderDetail = {
      ...BUNDLE_HELD,
      slots: [HELD.slots[0], ...BUNDLE_HELD.slots],
    };
    const fetchSpy = registrationFetch(MIXED_HELD);
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, MIXED_HELD);
    const button = await findContinueButton();

    // Standalone card + ONE bundle card = 2 forms for 3 slots.
    expect(
      screen.getAllByPlaceholderText(/as written on id card/i),
    ).toHaveLength(2);
    const cardTitles = Array.from(
      document.querySelectorAll('[data-slot="card-title"]'),
    ).map((el) => el.textContent ?? "");
    expect(cardTitles.some((title) => title.includes("Regular"))).toBe(true);
    expect(cardTitles.some((title) => title.includes("2-Day Bundle"))).toBe(
      true,
    );

    const user = userEvent.setup();
    await fillCard(user, 0, {
      name: "Solo Visitor",
      email: "solo@example.com",
      dob: "1999-09-09",
    });
    await fillCard(user, 1, {
      name: "Bundle Visitor",
      email: "bundle@example.com",
      dob: "2000-01-31",
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args: unknown[]) =>
        String(args[0]).includes(`/ticket/checkout/${MIXED_HELD.order_id}`),
      );
      expect(call).toBeDefined();
      const body = JSON.parse(String(call?.[1]?.body));
      // 3 slots on the wire: the standalone entry independent, the bundle
      // pair identical.
      expect(body.attendees).toHaveLength(3);
      const byId = new Map(
        body.attendees.map((a: { id: string; name: string; email: string }) => [
          a.id,
          a,
        ]),
      );
      expect(byId.get(HELD.slots[0].id)).toMatchObject({
        name: "Solo Visitor",
        email: "solo@example.com",
      });
      for (const slot of BUNDLE_HELD.slots) {
        expect(byId.get(slot.id)).toMatchObject({
          name: "Bundle Visitor",
          email: "bundle@example.com",
        });
      }
    });
  });

  it("shows one unnumbered form per unit when the same bundle is purchased twice", async () => {
    const unitSlot = (id: string, unit: number, day: string) => ({
      id,
      ticket_type_name: day,
      package_name: "2-Day Bundle",
      package_id: BUNDLE_PACKAGE_ID,
      package_unit: unit,
      name: null,
      email: null,
      phone: null,
      dob: null,
      gender_id: null,
      gender: null,
    });
    const TWO_UNITS_HELD: TicketOrderDetail = {
      ...BUNDLE_HELD,
      items: [{ ...BUNDLE_HELD.items[0], quantity: 2, subtotal: "1100000.00" }],
      slots: [
        unitSlot("71111111-1111-1111-1111-111111111111", 1, "Day 1 Pass"),
        unitSlot("72222222-2222-2222-2222-222222222222", 1, "Day 2 Pass"),
        unitSlot("73333333-3333-3333-3333-333333333333", 2, "Day 1 Pass"),
        unitSlot("74444444-4444-4444-4444-444444444444", 2, "Day 2 Pass"),
      ],
    };
    const fetchSpy = registrationFetch(TWO_UNITS_HELD);
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, TWO_UNITS_HELD);
    const button = await findContinueButton();

    // One form per purchased unit (4 slots → 2 forms). Spec 019 FR-011: the
    // "Visitor 1" / "Visitor 2" numbering that used to trail each heading is
    // gone — it read as an instruction the order does not impose, since any
    // holder may go on any card.
    expect(
      screen.getAllByPlaceholderText(/as written on id card/i),
    ).toHaveLength(2);
    // queryAll rather than query: the singular form THROWS on multiple matches,
    // so before the change this assertion would have died with a lookup error
    // instead of reporting the two labels it found.
    expect(screen.queryAllByText(/^Visitor \d+$/)).toHaveLength(0);

    // FR-012 and FR-014, and the reason this test is not just the assertion
    // above: "no visitor number" would also be satisfied by the cards vanishing
    // altogether. Both are still here, still titled with the bundle, still
    // badged with what they cover.
    // Counted as card TITLES rather than as every mention of the name: the
    // bundle is also named in each card's body and again in the Order Summary
    // beside the form, so a bare text count answers a different question.
    const form = screen.getByRole("form", { name: /visitor registration/i });
    const titles = Array.from(
      form.querySelectorAll('[data-slot="card-title"]'),
    );
    expect(titles).toHaveLength(2);
    for (const title of titles) {
      expect(title).toHaveTextContent("2-Day Bundle");
      expect(title).toHaveTextContent("2 tickets");
    }

    const user = userEvent.setup();
    await fillCard(user, 0, {
      name: "First Guest",
      email: "first@example.com",
      dob: "2000-01-31",
    });
    await fillCard(user, 1, {
      name: "Second Guest",
      email: "second@example.com",
      dob: "2001-02-01",
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    await waitFor(() => {
      const call = fetchSpy.mock.calls.find((args: unknown[]) =>
        String(args[0]).includes(`/ticket/checkout/${TWO_UNITS_HELD.order_id}`),
      );
      expect(call).toBeDefined();
      const body = JSON.parse(String(call?.[1]?.body));
      // 4 payload entries: unit 1's pair carries the first guest, unit 2's the
      // second — each unit internally identical.
      expect(body.attendees).toHaveLength(4);
      const byId = new Map(
        body.attendees.map((a: { id: string; email: string }) => [
          a.id,
          a.email,
        ]),
      );
      expect(byId.get(TWO_UNITS_HELD.slots[0].id)).toBe("first@example.com");
      expect(byId.get(TWO_UNITS_HELD.slots[1].id)).toBe("first@example.com");
      expect(byId.get(TWO_UNITS_HELD.slots[2].id)).toBe("second@example.com");
      expect(byId.get(TWO_UNITS_HELD.slots[3].id)).toBe("second@example.com");
    });
  });

  it("routes a server error on a fanned-out entry back onto the bundle form", async () => {
    const message =
      "All tickets in the same bundle must use the same visitor information.";
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (String(url).includes("/ticket/genders")) {
        return Promise.resolve(envelope(GENDERS));
      }
      if (String(url).includes("/ticket/checkout/")) {
        // The server indexes the fanned-out payload: entry 1 is the bundle's
        // second slot, which the UI shows as the one bundle card.
        return Promise.resolve(
          jsonResponse(
            {
              code: 400001,
              message: "The visitor forms do not match the order's tickets.",
              data: { "attendees[1].dob": message },
            },
            400,
          ),
        );
      }
      return Promise.resolve(unwrapped(BUNDLE_HELD));
    });
    stubGlobal("fetch", fetchSpy);

    renderOrder(PENDING.event.slug, BUNDLE_HELD);
    const button = await findContinueButton();

    const user = userEvent.setup();
    await fillCard(user, 0, {
      name: "Bundle Visitor",
      email: "visitor@example.com",
      dob: "2000-01-31",
    });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);

    // Payload index 1 remaps to the single visible bundle card's dob field.
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});

// --- A card title that does not fit hands its text to a tooltip --------------

describe("order page — the card heading", () => {
  it("shows the whole heading rather than clipping it", async () => {
    stubGlobal("fetch", registrationFetch(BUNDLE_HELD));

    renderOrder(PENDING.event.slug, BUNDLE_HELD);
    await findContinueButton();

    const title = document.querySelector('[data-slot="card-title"]');
    expect(title).not.toBeNull();

    expect(title).toHaveTextContent("2-Day Bundle");
    // `truncate` is what used to hide the tail; the wrap is what replaced it.
    expect(title).not.toHaveClass("truncate");
    expect(title).toHaveClass("flex", "flex-wrap");
    // lg:w-full is load-bearing, not decoration, and it is specifically NOT
    // flex-1. The header is flex-wrap-reverse with two children — this heading
    // and the delivery notice — so a heading that claims the whole row pushes
    // the notice onto a second line, which wrap-reverse then renders ABOVE it.
    // That is what puts the notice top-right of the header (Figma 206-1804).
    // flex-1 would grow the heading and leave the notice beside it instead.
    expect(title).toHaveClass("lg:w-full");
  });

  it("offers no tooltip, because nothing is hidden to reveal", async () => {
    stubGlobal("fetch", registrationFetch(BUNDLE_HELD));

    renderOrder(PENDING.event.slug, BUNDLE_HELD);
    await findContinueButton();

    const title = document.querySelector('[data-slot="card-title"]');
    await userEvent.setup().hover(title as HTMLElement);

    await waitFor(() =>
      expect(screen.queryByText("2-Day Bundle · 2 tickets")).toBeNull(),
    );
  });

  it("keeps the badge against the right edge, wrapped or not", async () => {
    stubGlobal("fetch", registrationFetch(BUNDLE_HELD));

    renderOrder(PENDING.event.slug, BUNDLE_HELD);
    await findContinueButton();

    const title = document.querySelector('[data-slot="card-title"]');
    // ml-auto is what holds the badge right whether it shares the name's line
    // or drops onto its own; shrink-0 stops it being squeezed on the way.
    const badge = within(title as HTMLElement).getByText("2 tickets");
    expect(badge).toHaveClass("ml-auto", "shrink-0");
  });
});
