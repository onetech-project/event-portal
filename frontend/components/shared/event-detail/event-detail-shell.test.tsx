import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { EventDetailShell } from "./event-detail-shell";

afterEach(cleanup);

function shell(props: Partial<Parameters<typeof EventDetailShell>[0]> = {}) {
  return (
    <EventDetailShell
      title="Jazz Fest"
      basePath="/admin/event"
      active="edit"
      isAdmin
      status="PUBLISHED"
      {...props}
    >
      <p>tab body</p>
    </EventDetailShell>
  );
}

describe("EventDetailShell", () => {
  it("renders the active tab's body and the event's name", () => {
    render(shell());
    expect(
      screen.getByRole("heading", { name: "Jazz Fest", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByText("tab body")).toBeInTheDocument();
  });

  /**
   * FR-229: the delete control is the Super Admin's. An Admin's page does not
   * mount it — no disabled button, nothing to explain.
   */
  it("renders no header action when none is given", () => {
    render(shell());
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
  });

  it("renders the header action it is given", () => {
    render(shell({ headerAction: <button>Delete event</button> }));
    expect(
      screen.getByRole("button", { name: "Delete event" }),
    ).toBeInTheDocument();
  });

  /**
   * FR-241: the summary card row is DELETED. Revenue moved to the orders page,
   * where every order behind the figure lives; the status became the badge
   * below.
   *
   * Asserted as an ABSENCE, because the failure this catches is a revival —
   * someone re-adding a revenue figure here would put it back on a page with no
   * endpoint to feed it and no orders to check it against.
   */
  it("shows no revenue figures", () => {
    render(shell());
    expect(screen.queryByText(/charged to buyers/i)).toBeNull();
    expect(screen.queryByText(/after fees/i)).toBeNull();
    expect(screen.queryByText(/paid orders?/i)).toBeNull();
  });

  /**
   * FR-241, FR-244: the status is a badge beside the name, through the shared
   * component — so it wears the same colour as the list row that was clicked to
   * get here, and it costs no request.
   */
  it("shows the event's status beside its name", () => {
    render(shell({ status: "DRAFT" }));
    expect(screen.getByText("DRAFT")).toBeInTheDocument();
  });

  it("renders the tabs and body alongside the header", () => {
    render(shell());
    expect(screen.getByText("tab body")).toBeInTheDocument();
    // `getAllBy`, because TWO rails are in the DOM — one hidden by CSS at any
    // width (FR-239). In the browser `display: none` also keeps the hidden one
    // out of the accessibility tree; here no stylesheet applies, so both are
    // present and a singular query would fail on strict mode rather than on the
    // thing this scenario is about.
    //
    // The triggers carry role="tab" rather than role="link" — they are anchors
    // all the same (FR-237), which `event-tab-nav.test.tsx` pins by href.
    expect(screen.getAllByText("Event details")).toHaveLength(2);
  });

  /**
   * FR-236: NO maximum width. The page is a table surface — the Tickets tab,
   * orders and attendees are all data tables — and a centred column throws away
   * the width their columns need. The side gutter is a different thing and
   * stays.
   */
  it("is full width, with its side gutter intact", () => {
    const { container } = render(shell());
    const main = container.querySelector("main")!;
    expect(main.className).not.toMatch(/\bmax-w-/);
    expect(main.className).toMatch(/\bpx-6\b/);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * BACK RETURNS TO THE LIST AS IT WAS LEFT (spec 027 FR-250).
   *
   * An operator working a filtered, paged list opens several events in turn. A
   * bare link drops them on page 1 unfiltered every time, so they re-apply the
   * filter and re-page on every return — which is the whole reason they filtered.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("returns to the list with its page and filters intact", () => {
    render(shell({ backHref: "/super-admin/events?status=DRAFT&page=3" }));

    expect(
      screen.getByRole("link", { name: /back to events/i }),
    ).toHaveAttribute("href", "/super-admin/events?status=DRAFT&page=3");
  });

  /**
   * ABSENT FOR AN EVENT ADMIN, and the absence is the control. They hold one
   * event and `/admin` redirects to it (FR-232) — there is no list behind them,
   * so a back button would be a promise the workspace cannot keep.
   */
  it("renders no back control when none is given", () => {
    render(shell());
    expect(screen.queryByRole("link", { name: /back to events/i })).toBeNull();
  });

  /**
   * A LINK, never a history call: a deep link or a reload has no history entry,
   * so a history-based control silently does nothing on exactly the page an
   * operator is most likely to have bookmarked.
   */
  it("is a link rather than a history control", () => {
    render(shell({ backHref: "/super-admin/events" }));

    const back = screen.getByRole("link", { name: /back to events/i });
    expect(back.tagName).toBe("A");
    expect(back).toHaveAttribute("href");
  });
});
