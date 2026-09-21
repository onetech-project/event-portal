import { describe, expect, it, vi } from "vitest";

let pathname = "/admin";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  // See the note in useStaffWorkspacePrefix.test.ts: `mock.module` replaces the
  // module wholesale, so every hook the tree reaches for must be here.
  useParams: () => ({}),
}));

const { useStaffWorkspace } = await import("./useStaffWorkspace");

function at(path: string) {
  pathname = path;
}

describe("useStaffWorkspace", () => {
  it.each([
    ["/admin", "admin"],
    ["/admin/story-management", "admin"],
    ["/super-admin", "super-admin"],
    ["/super-admin/events/e1", "super-admin"],
  ])("reads %s as %s", (path, expected) => {
    at(path);
    expect(useStaffWorkspace() as string).toBe(expected);
  });

  // Only two workspaces share screens. A till or a scanner reaching one of them
  // is a component rendered where it was never designed to be.
  it.each(["/tenant", "/game-master", "/gate-keeper", "/events/x", "/"])(
    "refuses %s, which shares no screens",
    (path) => {
      at(path);
      expect(() => useStaffWorkspace()).toThrow(
        /not an Admin or Super Admin screen/,
      );
    },
  );
});
