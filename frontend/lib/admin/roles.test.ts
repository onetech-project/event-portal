import { describe, expect, it } from "bun:test";

import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_LABELS,
  ROLE_SUPER_ADMIN,
  ROLE_TENANT,
  creatableRoles,
  needsAssignment,
} from "./roles";

describe("creatableRoles", () => {
  /**
   * FR-190: four roles, and NEVER Super Admin — no console surface creates one.
   * Admin is offered only to a Super Admin, which is FR-042 and FR-047 rendered
   * rather than a new rule invented for the screen.
   */
  it("offers an event admin three roles, without Admin", () => {
    expect(creatableRoles(false)).toEqual([
      ROLE_TENANT,
      ROLE_GAME_MASTER,
      ROLE_GATE_KEEPER,
    ]);
  });

  it("offers a super admin the same three plus Admin", () => {
    expect(creatableRoles(true)).toEqual([
      ROLE_TENANT,
      ROLE_GAME_MASTER,
      ROLE_GATE_KEEPER,
      ROLE_ADMIN,
    ]);
  });

  it("never offers Super Admin on either surface", () => {
    expect(creatableRoles(false)).not.toContain(ROLE_SUPER_ADMIN);
    expect(creatableRoles(true)).not.toContain(ROLE_SUPER_ADMIN);
  });

  /**
   * FR-182 makes user management the only place an account is made, so omitting
   * Gate Keeper here would leave FR-049's role with no creation route at all.
   * The design draws no Gate Keeper badge; that is the drawing being incomplete.
   */
  it("includes Gate Keeper, which nothing else can create", () => {
    expect(creatableRoles(false)).toContain(ROLE_GATE_KEEPER);
  });
});

describe("needsAssignment", () => {
  /**
   * FR-005: Gate Keeper and Admin are held on the EVENT, so the wizard must ask
   * them for nothing — a booth picker shown to a Gate Keeper has no correct
   * answer.
   */
  it("is true only for the roles held on a tenant or a booth", () => {
    expect(needsAssignment(ROLE_TENANT)).toBe(true);
    expect(needsAssignment(ROLE_GAME_MASTER)).toBe(true);
    expect(needsAssignment(ROLE_GATE_KEEPER)).toBe(false);
    expect(needsAssignment(ROLE_ADMIN)).toBe(false);
    expect(needsAssignment(ROLE_SUPER_ADMIN)).toBe(false);
    expect(needsAssignment(null)).toBe(false);
  });
});

describe("ROLE_LABELS", () => {
  /**
   * FR-191: the CANONICAL name. The design's badge reads "Booth Op."; that
   * denotes Game Master and is not a fifth name for it, and FR-039 makes surface
   * naming normative.
   */
  it("calls role 2 Game Master, never Booth Op.", () => {
    expect(ROLE_LABELS[ROLE_GAME_MASTER]).toBe("Game Master");
    expect(Object.values(ROLE_LABELS)).not.toContain("Booth Op.");
  });
});
