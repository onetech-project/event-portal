import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EventFrame } from "./event-frame";
import type { EventDetail } from "@/types/event/event";

const SLUG = "manjo-2026";

// Mutable so each test can choose which screen of the journey it frames. The
// detail page is the default; journey screens set a deeper path.
let pathname = `/events/${SLUG}`;
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

const EVENT: EventDetail = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Manjo Jakarta 2026",
  slug: SLUG,
  venue: "JIExpo",
  address: "Kemayoran",
  start_date: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  end_date: new Date(Date.now() + 4 * 86_400_000).toISOString(),
  banner_url: null,
  logo_url: null,
  description: null,
  scale: null,
  activities: [],
  guest_stars: [],
  guidelines: [],
  social_links: [],
  has_terms: true,
};

/**
 * The event arrives as a prop now (frontend-architecture-refactor FR-005a) — the layout fetches it, so
 * this component never sees a pending state and there is no query client here.
 */
function renderFrame(event: EventDetail = EVENT) {
  return render(
    <EventFrame event={event}>
      <p>nested screen</p>
    </EventFrame>,
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  pathname = `/events/${SLUG}`;
});

/**
 * The rail is placed from the pathname alone, which is why it survived the move
 * to the server unchanged.
 *
 * There is no longer a "while the event is loading" case to test: the layout
 * awaits the event before this renders at all, so the zeroed-countdown skeleton
 * that spec 008 FR-008 forbids is now impossible by construction rather than
 * avoided by a guard.
 */
describe("EventFrame — the progress rail", () => {
  it("renders on journey screens", () => {
    pathname = `/events/${SLUG}/tickets`;

    renderFrame();

    expect(screen.getByText("Booking")).toBeTruthy();
  });

  it("is absent on the detail page — a landing page, not a step (Figma 4-5)", () => {
    renderFrame();

    expect(screen.queryByText("Booking")).toBeNull();
  });

  it("does not block the nested screen", () => {
    renderFrame();

    expect(screen.getByText("nested screen")).toBeTruthy();
  });
});

// There is no "unknown event" case here any more. The layout raises a 404
// before this component is built, so the missing-event screen is the route
// group's not-found page and is covered by the acceptance suite instead.

describe("EventFrame — resolved event", () => {
  it("renders the countdown, the rail, and the nested screen together", () => {
    pathname = `/events/${SLUG}/tickets`;

    renderFrame();

    expect(screen.getByText(/event starts in/i)).toBeTruthy();
    expect(screen.getByText("Booking")).toBeTruthy();
    expect(screen.getByText("nested screen")).toBeTruthy();
  });

  // Spec 007 FR-003, clarified 2026-09-23 (User Story 1 scenario 5): the
  // countdown used to drop out of the frame at the start. It now stays in it,
  // under the same label, at zero on every unit.
  it("keeps the countdown, frozen at zero, beside the rail and the nested screen once the event has started", () => {
    pathname = `/events/${SLUG}/tickets`;

    renderFrame({
      ...EVENT,
      start_date: new Date(Date.now() - 86_400_000).toISOString(),
    });

    expect(screen.getByText("nested screen")).toBeTruthy();
    expect(screen.getByText(/event starts in/i)).toBeTruthy();
    for (const unit of ["Days", "Hours", "Min", "Sec"]) {
      expect(screen.getByText(unit).previousElementSibling?.textContent).toBe(
        "00",
      );
    }
    expect(screen.getByText("Booking")).toBeTruthy();
  });
});

// Spec 022 FR-010a. The registration route lives under this layout only because
// it shares the `/events/[slug]` segment — the App Router gives a nested route no
// way to opt out of a parent layout, so the exclusion happens inside the frame.
//
// Left inherited, an invited guest would be shown a progress rail whose steps
// include "Payment" on a surface FR-015 forbids from presenting any payment step,
// and a countdown for a sale they are not part of. Both are silent: the page
// renders, nothing errors, and only a reader notices the free invitation form is
// advertising a checkout.
describe("EventFrame — the free registration route is not a purchase journey", () => {
  it("renders neither the countdown nor the booking rail", () => {
    pathname = `/events/${SLUG}/register/33333333-3333-3333-3333-333333333333`;

    renderFrame();

    expect(screen.getByText("nested screen")).toBeTruthy();

    expect(screen.queryByText("Payment")).toBeNull();
    expect(screen.queryByText("Booking")).toBeNull();
    expect(screen.queryByText(/event starts in/i)).toBeNull();
    expect(screen.queryByText("Days")).toBeNull();
  });

  it("excludes the confirmation page too, not only the form", () => {
    pathname = `/events/${SLUG}/register/33333333-3333-3333-3333-333333333333/success`;

    renderFrame();

    expect(screen.getByText("nested screen")).toBeTruthy();

    expect(screen.queryByText("Payment")).toBeNull();
    expect(screen.queryByText("Booking")).toBeNull();
  });

  // The exclusion is keyed on the segment, so it must not swallow the purchase
  // journey it sits beside. Asserting only the negative would pass against a
  // predicate that matched everything.
  it("still frames an ordinary purchase screen", () => {
    pathname = `/events/${SLUG}/orders/ORD-20260801-A1B2C3D4`;

    renderFrame();

    expect(screen.getByText("nested screen")).toBeTruthy();

    expect(screen.getByText("Registration")).toBeTruthy();
  });
});
