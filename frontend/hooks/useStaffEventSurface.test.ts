import { describe, expect, it, vi } from "vitest";

let pathname = "/admin";
let params: Record<string, string | string[] | undefined> = {};
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => params,
}));

const { useStaffEventSurface } = await import("./useStaffEventSurface");

function at(
  path: string,
  routeParams: Record<string, string | string[] | undefined> = {},
) {
  pathname = path;
  params = routeParams;
}

describe("useStaffEventSurface", () => {
  it("needs no event for an Admin, whose event comes from their credential", () => {
    at("/admin/event");
    expect(useStaffEventSurface()).toEqual({ workspace: "admin" });
  });

  it("reads the Super Admin's event from the address", () => {
    at("/super-admin/events/e1/tickets", { id: "e1" });
    expect(useStaffEventSurface()).toEqual({
      workspace: "super-admin",
      eventId: "e1",
    });
  });

  it("takes the first value when the framework hands back an array", () => {
    at("/super-admin/events/e1", { id: ["e1", "e2"] });
    expect(useStaffEventSurface()).toEqual({
      workspace: "super-admin",
      eventId: "e1",
    });
  });

  /*
   * A Super Admin screen that cannot say WHICH event must not act on another
   * one. Both of these addresses are real — creating an event, and the
   * cross-event story list — and a component needing an event on either is
   * misplaced rather than unlucky.
   */
  it.each(["/super-admin/events/new", "/super-admin/story-management"])(
    "refuses %s, which names no event",
    (path) => {
      at(path);
      expect(() => useStaffEventSurface()).toThrow(/names no event/);
    },
  );

  it("refuses an address outside both workspaces", () => {
    at("/tenant");
    expect(() => useStaffEventSurface()).toThrow(
      /not an Admin or Super Admin screen/,
    );
  });
});

/**
 * The OPTIONAL overload, which is what absorbed `useStaffEventSurfaceIfAny`.
 *
 * The null is the whole reason it exists, and it has exactly one caller: the
 * fee form. On an event's detail tab it writes that event's fee; on the
 * platform's own fees page — addressed by no event — it writes a GLOBAL fee
 * applying to all of them. Both are correct, and only the address tells them
 * apart, so a throw would make one of the two surfaces impossible.
 */
describe("useStaffEventSurface({ optional: true })", () => {
  it("answers null for a Super Admin screen that names no event", () => {
    at("/super-admin/fees");
    expect(useStaffEventSurface({ optional: true })).toBeNull();
  });

  it("reads the event when the address carries one", () => {
    at("/super-admin/events/e1/fees", { id: "e1" });
    expect(useStaffEventSurface({ optional: true })).toEqual({
      workspace: "super-admin",
      eventId: "e1",
    });
  });

  // An Admin's event comes from their credential, so there is never nothing to
  // answer — null for them would mean the fee form had no event to write to on
  // a screen where it certainly does.
  it("is never null for an Admin", () => {
    at("/admin/event");
    expect(useStaffEventSurface({ optional: true })).toEqual({
      workspace: "admin",
    });
  });

  /*
   * `optional` SWALLOWS A MISSING EVENT, NOT A MISPLACED COMPONENT. Outside
   * both workspaces is still a throw: "no event here" and "this screen does not
   * belong here" are different answers, and only the second is a mistake.
   */
  it("still refuses an address outside both workspaces", () => {
    at("/tenant");
    expect(() => useStaffEventSurface({ optional: true })).toThrow(
      /not an Admin or Super Admin screen/,
    );
  });
});
