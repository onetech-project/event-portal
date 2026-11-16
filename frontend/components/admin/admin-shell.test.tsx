import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/admin/tenants";

vi.mock("next/navigation", () => ({
  // EVERY hook the tree reaches for — see the note in the sibling tests.
  // `mock.module` replaces the module wholesale, so a missing export is not a
  // missing value but a module that will not load: leaving out `useRouter`
  // broke every neighbour that imports it, and leaving out `useParams` broke
  // the shell itself once `useStaffEventSurface` started reading the route.
  usePathname: () => pathname,
  useParams: () => ({}),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/services/login/logout", () => ({ logout: vi.fn() }));

const { AdminShell } = await import("./admin-shell");

afterEach(cleanup);

describe("AdminShell", () => {
  it("offers the workspace's destinations", () => {
    pathname = "/admin/tenants";
    render(
      <AdminShell>
        <p>content</p>
      </AdminShell>,
    );

    // FR-218's list, exactly. It is the authority over the design here, and
    // over the menu the 2026-09-04 clarification recorded.
    for (const label of [
      "Leaderboard Management",
      "Tenant Management",
      "Booth Management",
      "Story Management",
      "Event Management",
      "User Management",
      "Point Management",
      "Visitor History",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  /*
   * WHAT THE RAIL MUST NOT CARRY, asserted because an absence is exactly what a
   * "render every link" test cannot see.
   *
   * "Branding" and "Your password" both left the rail (FR-218) and NEITHER
   * screen was deleted — Branding is inside Event Management now, and the
   * password screen hangs off the profile card below. Deleting a nav entry takes
   * away the only route to a working screen, which is why both were re-parented
   * rather than dropped.
   *
   * "Story Management" was in this list until spec 029 shipped its screen
   * (2026-09-16) — the same rule, applied the other way: an entry arrives WITH
   * its screen, and now that the screen exists the entry belongs above.
   */
  it("carries no entry the design drew but this feature does not ship", () => {
    pathname = "/admin/tenants";
    render(
      <AdminShell>
        <p>content</p>
      </AdminShell>,
    );

    for (const gone of ["Branding"]) {
      expect(screen.queryByRole("link", { name: gone })).toBeNull();
    }
  });

  // "Your password" is not a rail entry any more; it is inside the PROFILE, and
  // the footer card is the route to it (FR-219, FR-224). Losing the route
  // entirely would leave FR-020's "no self-service recovery" as the only path,
  // which is a different product.
  //
  // The href changed on 2026-09-11: it pointed at `/admin/password`, a bare form
  // wearing the word "profile" in a comment, until FR-224 built the page FR-219
  // had assumed existed and FR-227 deleted the old route. This assertion is what
  // catches the deletion shipping without the retarget — which would turn the
  // only route to a password change into a 404.
  it("reaches the profile through the footer card", () => {
    pathname = "/admin/tenants";
    render(
      <AdminShell>
        <p>content</p>
      </AdminShell>,
    );

    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute(
      "href",
      "/admin/profile",
    );
  });

  /*
   * "renders the login screen without the chrome" was HERE.
   *
   * `/admin/login` shared this route group, so the shell had to exclude it or a
   * signed-out visitor would be shown a sidebar of destinations they cannot
   * reach. The five per-workspace login screens are gone (clarified
   * 2026-09-02); the one generic `/login` sits outside every workspace group,
   * so this layout never wraps it and there is no exception to test.
   *
   * The concern it guarded is now structural rather than conditional, which is
   * why it is deleted rather than rewritten: there is no code path left that
   * could put the chrome around a login screen.
   */

  // Every link is refused by the API unless the actor's role holds the route,
  // and each is scoped to the caller's own event by a WHERE clause. Nothing
  // here names an event, and nothing here should.
  it("names no event in any destination", () => {
    pathname = "/admin/tenants";
    render(
      <AdminShell>
        <p>content</p>
      </AdminShell>,
    );

    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).toMatch(/^\/admin\//);
    }
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE RAIL WEARS THE EVENT'S LOGO (FR-253).
   *
   * `SidebarShell` has always declared `logoUrl` and fallen back to a generic
   * mark when it was absent — and nothing ever passed one, so an uploaded logo
   * never reached the rail. That reads as a failed upload when the upload
   * worked: the image is stored and served, it just had no route to the header.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("shows the event's logo in the rail when there is one", () => {
    render(
      <AdminShell logoUrl="https://cdn.example/logo.png">
        <p>body</p>
      </AdminShell>,
    );

    const logo = screen
      .getAllByRole("img")
      .find(
        (img) => img.getAttribute("src") === "https://cdn.example/logo.png",
      );
    expect(logo).toBeDefined();
  });

  /**
   * An event that has not uploaded a logo is ORDINARY, not an error — it gets
   * the platform's Manjo mark, exactly as the Super Admin's console does and as
   * every guest surface does (spec 033 FR-007, FR-010). It was a store glyph
   * the rail drew on its own until the sidebar joined the shared `EventMark`.
   */
  it("falls back to the Manjo mark when there is no logo", () => {
    render(
      <AdminShell logoUrl={null}>
        <p>body</p>
      </AdminShell>,
    );

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
  });
});
