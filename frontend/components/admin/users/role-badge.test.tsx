import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_SUPER_ADMIN,
  ROLE_TENANT,
} from "@/lib/admin/roles";

import { RoleBadge } from "./role-badge";

afterEach(cleanup);

/** The pill's own classes, which is where the colour lives. */
function badgeClass(container: HTMLElement): string {
  return container.firstElementChild?.className ?? "";
}

describe("RoleBadge", () => {
  /**
   * FR-205: the same colour the summary card uses. Both read `role-visuals.tsx`,
   * so a reader who learns "amber means Game Master" from the card finds the
   * same amber on the row.
   */
  it("wears the role's own colour", () => {
    for (const [roleID, colour] of [
      [ROLE_SUPER_ADMIN, "text-destructive"],
      [ROLE_ADMIN, "text-emerald-500"],
      [ROLE_TENANT, "text-sky-500"],
      [ROLE_GAME_MASTER, "text-amber-500"],
      [ROLE_GATE_KEEPER, "text-violet-500"],
    ] as const) {
      const { container, unmount } = render(<RoleBadge roleID={roleID} />);
      expect(badgeClass(container)).toContain(colour);
      unmount();
    }
  });

  /** Its own colour at 10%, as the drawing has it — the cards' rule exactly. */
  it("fills the pill with that colour at ten percent", () => {
    const { container } = render(<RoleBadge roleID={ROLE_TENANT} />);
    expect(badgeClass(container)).toContain("bg-sky-500/10");
  });

  it("carries the role's glyph", () => {
    const { container } = render(<RoleBadge roleID={ROLE_GAME_MASTER} />);
    expect(container.querySelector("svg")).toBeTruthy();
  });

  /**
   * FR-039: the CANONICAL name, not the drawing's. Design node 2210-4643 reads
   * "Booth Op."; that denotes Game Master and is not a fifth name for it.
   */
  it("uses the canonical role name, not the design's shorthand", () => {
    render(<RoleBadge roleID={ROLE_GAME_MASTER} name="Booth Op." />);

    expect(screen.getByText("Game Master")).toBeTruthy();
    expect(screen.queryByText("Booth Op.")).toBeNull();
  });

  /**
   * A role id outside the seeded five still has to RENDER — the roster shows
   * what the server sent. It falls back to the server's name in a neutral
   * outline rather than borrowing another role's colour, which would assert a
   * meaning nobody chose.
   */
  it("renders an unknown role neutrally, using the server's name", () => {
    const { container } = render(<RoleBadge roleID={99} name="Auditor" />);

    expect(screen.getByText("Auditor")).toBeTruthy();
    expect(badgeClass(container)).toContain("text-muted-foreground");
    expect(badgeClass(container)).not.toContain("text-sky-500");
    expect(container.querySelector("svg")).toBeNull();
  });
});
