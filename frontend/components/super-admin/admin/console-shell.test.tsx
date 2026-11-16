import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

let pathname = "/super-admin/events";
vi.mock("next/navigation", () => ({
  // Every hook the tree reaches for. `mock.module` replaces the module
  // wholesale, so an omitted export is a module that will not load rather than
  // a value that is undefined — `useParams` is here because the staff
  // workspace hooks read the route's own parameters.
  usePathname: () => pathname,
  useParams: () => ({}),
}));

// The sign-out action is a server action; importing it into a unit test would
// drag the whole server module in. Stubbed at the boundary, which is also what
// keeps this a test of the chrome rather than of sign-out.
vi.mock("@/services/login/logout", () => ({
  logout: () => {},
}));

const { ConsoleShell } = await import("./console-shell");

function renderAt(at: string) {
  cleanup();
  pathname = at;
  return render(
    <ConsoleShell>
      <main>page body</main>
    </ConsoleShell>,
  );
}

describe("ConsoleShell", () => {
  it("wraps the console in the sidebar shell", () => {
    renderAt("/super-admin/events");

    expect(screen.getByText("Super Admin")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();
    expect(screen.getByText("page body")).toBeInTheDocument();
  });

  // A Super Admin acts on no single event, so there is never a logo to wear:
  // the rail always shows the platform's Manjo mark (spec 033 FR-007).
  it("wears the Manjo mark in the rail", () => {
    renderAt("/super-admin/events");

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
  });

  /**
   * Every destination, in the order the two sections put them (design node
   * 1109-7764): the day-to-day surfaces first, then a "System" group.
   *
   * Asserted as an ORDERED list because the grouping is the thing that changed,
   * and a set comparison would pass whatever order they came out in. Grouping
   * is presentation only — every one of these is still refused by the API
   * unless the actor's role holds the route.
   */
  it("offers every console destination, grouped as the design orders them", () => {
    renderAt("/super-admin/events");

    expect(screen.getAllByRole("link").map((el) => el.textContent)).toEqual([
      "Events",
      // One event's ranking at a time, straight after the events it ranks.
      "Leaderboard",
      "Orders",
      // Renamed by spec 027 FR-271; the route is unchanged.
      "Attendance Overview",
      "Validate",
      "Fees",
      "Social",
      // Replaced the create-only Admins screen (spec 027 FR-182, FR-191): every
      // staff account is made in one place, Admins among them.
      "User Management",
      // Spec 029 US4: Instagram Story claims across every event, which is the
      // view that makes a pattern of abuse visible at all.
      "Story Management",
      /*
        "Your password" was the last rail entry until 2026-09-11 and is
        deliberately gone (FR-227). It moved into the PROFILE, which is reached
        from the footer card — the link below, whose text is the identity the
        card renders rather than a destination name.

        Both halves are asserted together on purpose: deleting the entry without
        giving this console a `profileHref` would leave a Super Admin no route to
        changing their own password at all, and the rail would simply look one
        item shorter.

        "SASuper Admin" is the avatar initials followed by the workspace name,
        both inside the link — the card renders an identity, not a destination.
      */
      "SASuper Admin",
    ]);

    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute(
      "href",
      "/super-admin/profile",
    );
  });

  it("labels the sections the design names", () => {
    renderAt("/super-admin/events");

    expect(screen.getByText("Main Menu")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
  });

  /*
   * "renders the login screen bare" was HERE, and it is gone because the
   * behaviour is no longer this component's (2026-09-03).
   *
   * Chrome around the login page would offer a signed-out visitor a sidebar of
   * destinations they cannot reach and a Sign out button for a session they do
   * not have — still true, still required. It is now guaranteed by ROUTING:
   * the console's pages live in a `(workspace)` group and `/super-admin/login`
   * sits outside it, so this layout never wraps that route. The same move
   * `/admin` already made.
   *
   * A component test cannot assert that, because the thing doing the work is
   * the file system. `lib/structure.test.ts` and the acceptance suite are where
   * it is checked.
   */

  it("keeps Leaderboard lit on an event's board", () => {
    // The board lives at `/super-admin/leaderboard/[id]`; the rail entry is the
    // bare address, which redirects there. Matched by prefix, so the section
    // stays marked on whichever event is showing.
    renderAt("/super-admin/leaderboard/6f1b0c9e-0000-4000-8000-000000000001");

    const active = screen
      .getAllByRole("link")
      .filter((el) => el.closest("[data-active]") !== null)
      .map((el) => el.textContent);
    expect(active).toEqual(["Leaderboard"]);
    expect(screen.getByRole("link", { name: "Leaderboard" })).toHaveAttribute(
      "href",
      "/super-admin/leaderboard",
    );
  });

  it("marks only the section being viewed", () => {
    renderAt("/super-admin/orders/6f1b0c9e-0000-4000-8000-000000000001");

    const active = screen
      .getAllByRole("link")
      .filter((el) => el.closest("[data-active]") !== null)
      .map((el) => el.textContent);
    expect(active).toEqual(["Orders"]);
  });
});
