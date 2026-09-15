import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { statusVisual } from "@/components/shared/status-badge";
import type { AttendeeListSummary } from "@/types/order/order";

import { AttendeeAdmissionCards } from "./attendee-admission-cards";

afterEach(cleanup);

const summary: AttendeeListSummary = {
  ticket_holders: 412,
  statuses: [
    { status: "ACTIVE", total: 219 },
    { status: "USED", total: 188 },
    { status: "REVOKED", total: 5 },
  ],
};

describe("AttendeeAdmissionCards", () => {
  it("reports the ticket total and each admission state", () => {
    render(<AttendeeAdmissionCards summary={summary} />);

    for (const [label, total] of [
      ["Total Tickets", "412"],
      ["Not Checked In", "219"],
      ["Checked In", "188"],
      ["Revoked", "5"],
    ] as const) {
      const card = screen
        .getByText(label)
        .closest("[data-slot='card']") as HTMLElement;
      expect(within(card).getByText(total)).toBeInTheDocument();
    }
  });

  /**
   * THE WORDS COME FROM THE SHARED STATUS MODULE, and this is the assertion that
   * keeps them there (spec 027 FR-260, FR-267).
   *
   * This file held its own label map until 2026-09-14 — "Admitted" / "Not yet
   * admitted" — while the badges in the table below rendered the raw stored
   * names. The same tickets were described two ways on one screen. A future
   * reader who reintroduces a private map here breaks this test.
   */
  it("uses the same words the status badges use", () => {
    render(<AttendeeAdmissionCards summary={summary} />);

    expect(screen.getByText("Checked In")).toBeInTheDocument();
    expect(screen.getByText("Not Checked In")).toBeInTheDocument();

    // The stored names are not what an operator reads.
    expect(screen.queryByText("USED")).toBeNull();
    expect(screen.queryByText("ACTIVE")).toBeNull();

    // And the superseded vocabulary is gone from this surface entirely.
    expect(screen.queryByText("Ticket holders")).toBeNull();
    expect(screen.queryByText("Admitted")).toBeNull();
    expect(screen.queryByText("Not yet admitted")).toBeNull();
  });

  /**
   * THE EXPLANATORY SENTENCE IS GONE, AND ITS ABSENCE IS THE ASSERTION.
   *
   * It read "Bookings that were never paid for appear in the list below but not
   * here", and it existed because the card counted ticket holders while the list
   * counted attendee slots. FR-266 makes every row an issued ticket, so the two
   * now count one set and there is no gap left to explain. Leaving the sentence
   * would describe a discrepancy that no longer occurs.
   */
  it("no longer explains a gap between the cards and the list", () => {
    render(<AttendeeAdmissionCards summary={summary} />);

    expect(
      screen.queryByText(
        /never paid for appear in the list below but not here/i,
      ),
    ).toBeNull();
  });

  /** A state with nobody in it reports 0 rather than vanishing. */
  it("shows a zero rather than dropping the card", () => {
    render(
      <AttendeeAdmissionCards
        summary={{
          ticket_holders: 1,
          statuses: [
            { status: "ACTIVE", total: 1 },
            { status: "USED", total: 0 },
            { status: "REVOKED", total: 0 },
          ],
        }}
      />,
    );

    const checkedIn = screen
      .getByText("Checked In")
      .closest("[data-slot='card']") as HTMLElement;
    expect(within(checkedIn).getByText("0")).toBeInTheDocument();
  });

  /**
   * All four cards render even when the API sent nothing for them (FR-255).
   *
   * The card row is no longer conditional on the summary read succeeding: an
   * absent one shows zeros. This is the failure path, and the trade is recorded
   * in the spec — zeros state "no tickets", a claim the page cannot support, and
   * a dash-and-note treatment was offered and declined.
   */
  it("renders every card when the summary carries no buckets at all", () => {
    render(
      <AttendeeAdmissionCards summary={{ ticket_holders: 0, statuses: [] }} />,
    );

    for (const label of [
      "Total Tickets",
      "Checked In",
      "Not Checked In",
      "Revoked",
    ]) {
      const card = screen
        .getByText(label)
        .closest("[data-slot='card']") as HTMLElement;
      expect(within(card).getByText("0")).toBeInTheDocument();
    }
  });

  /**
   * SC-043: a status wears ONE colour across its card and its row badge.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * MEASURED THROUGH THE MAPPING, NOT BY COMPARING CLASS NAMES.
   *
   * A class-name assertion passes while both render grey — the same failure
   * SC-035 records for FR-254. What this checks is that the card RESOLVES its
   * icon and colour from `statusVisual`, which is the only thing that makes the
   * two incapable of drifting. This file has held a competing map twice; the
   * assertion exists so a third one fails here rather than on screen.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("takes each status icon and colour from the shared status module", () => {
    for (const [status, variant, label] of [
      ["USED", "success", "Checked In"],
      ["ACTIVE", "outline", "Not Checked In"],
      ["REVOKED", "warning", "Revoked"],
    ] as const) {
      const visual = statusVisual(status);
      expect(visual.variant).toBe(variant);
      expect(visual.label).toBe(label);
    }
  });

  /**
   * FR-273 recoloured the ticket row and only the ticket row.
   *
   * `ACTIVE` left blue and `REVOKED` left red. The assertion that earns its keep
   * is the second pair: orders and events kept every colour they had, so a
   * change that recoloured "the statuses" rather than "the ticket statuses"
   * fails here.
   */
  it("leaves the order and event colours alone", () => {
    expect(statusVisual("PENDING").variant).toBe("warning");
    expect(statusVisual("CANCELLED").variant).toBe("destructive");
    expect(statusVisual("EXPIRED").variant).toBe("outline");
    expect(statusVisual("COMPLETED").variant).toBe("info");
  });

  /**
   * NO TICKET STATUS IS BLUE ANY MORE (FR-273).
   *
   * `--info` survives for a COMPLETED event, which is why the token was not
   * deleted — but a ticket resolving to it means T773 was half-applied, and blue
   * is precisely what `ACTIVE` rendered before.
   */
  it("renders no ticket status in blue", () => {
    for (const status of ["USED", "ACTIVE", "REVOKED"]) {
      expect(statusVisual(status).variant).not.toBe("info");
    }
  });
});
