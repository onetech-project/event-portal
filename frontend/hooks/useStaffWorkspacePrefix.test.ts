import { describe, expect, it, vi } from "vitest";

// Mutable module-scope values, the shape the other navigation-reading tests
// use. The hook below reads nothing else.
let pathname = "/admin";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  // Exported even though this hook never calls it: `mock.module` replaces the
  // module for the whole test process, so an omission is a module that will not
  // load for any neighbour that does call it.
  useParams: () => ({}),
}));

const { useStaffWorkspacePrefix } = await import("./useStaffWorkspacePrefix");

function at(path: string) {
  pathname = path;
}

/**
 * The same address, read as a PREFIX.
 *
 * One value serves the route and the API since migration 000060 made all five
 * workspaces spell their prefix the same way in both places — so these two
 * hooks now differ only in how NARROW they are, not in what they mean.
 */
describe("useStaffWorkspacePrefix", () => {
  it.each([
    ["/admin", "/admin"],
    ["/admin/event", "/admin"],
    ["/super-admin/events/e1/tickets", "/super-admin"],
    ["/tenant", "/tenant"],
    ["/tenant/TIX-0001", "/tenant"],
    ["/game-master", "/game-master"],
    ["/game-master/TIX-0001", "/game-master"],
    ["/gate-keeper", "/gate-keeper"],
    ["/gate-keeper/TIX-0001", "/gate-keeper"],
  ])("reads %s as %s", (path, expected) => {
    at(path);
    expect(useStaffWorkspacePrefix() as string).toBe(expected);
  });

  /*
   * THE GATE KEEPER USED TO BE THE EXCEPTION and is not any more: its screens
   * are `/gate-keeper` and its API is now `/gate-keeper` too. This case is kept
   * pointing at it because that is where a reintroduced short form would land
   * first.
   */
  it("names the Gate Keeper the same way its API does", () => {
    at("/gate-keeper/TIX-0001");
    expect(useStaffWorkspacePrefix()).toBe("/gate-keeper");
  });

  it.each(["/", "/events/manjo-2026", "/admin-ish", "/api/admin"])(
    "refuses %s rather than guessing",
    (path) => {
      at(path);
      expect(() => useStaffWorkspacePrefix()).toThrow(
        /is not a staff workspace/,
      );
    },
  );
});
