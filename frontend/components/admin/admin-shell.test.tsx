import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

let pathname = "/admin/tenants";

mock.module("next/navigation", () => ({
  // BOTH hooks — see the note in the sibling tests. `mock.module` replaces the
  // module for the whole test process, so exporting only `usePathname` here
  // broke every neighbour that imports `useRouter`.
  usePathname: () => pathname,
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
}));

mock.module("@/services/login/logout", () => ({ logout: mock() }));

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

    for (const label of [
      "Leaderboard Management",
      "Tenant Management",
      "Booth Management",
      "Points",
      "Points history",
      "Branding",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }
    expect(screen.getByText("content")).toBeInTheDocument();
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
});
