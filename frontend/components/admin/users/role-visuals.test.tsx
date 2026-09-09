import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_SUPER_ADMIN,
  ROLE_TENANT,
} from "@/lib/admin/roles";

import { RoleIcon, roleVisual } from "./role-visuals";

afterEach(cleanup);

/**
 * How a role LOOKS (spec 027 FR-202).
 *
 * The colours are asserted as WHOLE class strings because that is the failure
 * mode worth pinning: Tailwind scans source text, so a colour assembled by
 * interpolation compiles to no style at all — and only in a production build,
 * where nothing in this tier would ever see it.
 */
describe("roleVisual", () => {
  it("gives the three drawn roles the design's sampled colours", () => {
    // #10B981 / #0EA5E9 / #F59E0B, sampled from node 2215-8224.
    expect(roleVisual(ROLE_ADMIN)?.tile).toContain("text-emerald-500");
    expect(roleVisual(ROLE_TENANT)?.tile).toContain("text-sky-500");
    expect(roleVisual(ROLE_GAME_MASTER)?.tile).toContain("text-amber-500");
  });

  /**
   * Neither is drawn. Super Admin was asked for as "red, destructive like" and
   * takes the project token rather than a raw red so it matches the Inactive
   * badge and the delete action; Gate Keeper takes the one hue the other four
   * leave free.
   */
  it("gives the two undrawn roles their chosen colours", () => {
    expect(roleVisual(ROLE_SUPER_ADMIN)?.tile).toContain("text-destructive");
    expect(roleVisual(ROLE_GATE_KEEPER)?.tile).toContain("text-violet-500");
  });

  /** Every role's tile fill is its own colour at 10%, as the design draws it. */
  it("fills each tile with its own colour at ten percent", () => {
    for (const [roleID, fill] of [
      [ROLE_SUPER_ADMIN, "bg-destructive/10"],
      [ROLE_ADMIN, "bg-emerald-500/10"],
      [ROLE_TENANT, "bg-sky-500/10"],
      [ROLE_GAME_MASTER, "bg-amber-500/10"],
      [ROLE_GATE_KEEPER, "bg-violet-500/10"],
    ] as const) {
      expect(roleVisual(roleID)?.tile).toContain(fill);
    }
  });

  /** No colour is shared: the hue is what identifies the role at a glance. */
  it("gives every role a distinct colour", () => {
    const roles = [
      ROLE_SUPER_ADMIN,
      ROLE_ADMIN,
      ROLE_TENANT,
      ROLE_GAME_MASTER,
      ROLE_GATE_KEEPER,
    ];
    const texts = roles.map((id) => roleVisual(id)?.text);
    expect(new Set(texts).size).toBe(roles.length);
  });

  it("has nothing for a role outside the seeded five", () => {
    expect(roleVisual(99)).toBeUndefined();
    expect(roleVisual(null)).toBeUndefined();
  });
});

describe("RoleIcon", () => {
  it("draws a bare glyph by default and a tinted tile on request", () => {
    const { container, unmount } = render(<RoleIcon roleID={ROLE_TENANT} />);
    expect(container.querySelector("span")).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
    unmount();

    const tiled = render(<RoleIcon roleID={ROLE_TENANT} tile />);
    expect(tiled.container.querySelector("span")?.className).toContain(
      "bg-sky-500/10",
    );
  });

  /**
   * Nothing renders for a role the design has no colour for. A fallback glyph
   * would quietly draw it instead of making the omission visible.
   */
  it("renders nothing for a role outside the seeded five", () => {
    const { container } = render(<RoleIcon roleID={99} tile />);
    expect(container.innerHTML).toBe("");
  });

  /** Decorative: the label beside it carries the name (FR-039). */
  it("hides the glyph from assistive technology", () => {
    render(<RoleIcon roleID={ROLE_ADMIN} />);
    expect(screen.queryByRole("img")).toBeNull();
  });
});
